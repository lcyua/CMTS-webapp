import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../src/seed';
import type {State} from '../src/domain';
import {RESET_STUDENT_PIN,validateStudentPasswordResetInput,canonicalStudentPasswordResetInput,type StudentPasswordResetInput} from '../src/student-password-reset';
import {resetAllStudentPasswords} from '../worker/student-password-reset';
import {changeStudentPassword,verifyStudentPinV2,STUDENT_PIN_V2} from '../worker/student-password';
import {digest} from '../worker/credentials';
import {studentPinVaultPath,openStudentPin} from '../worker/student-pin-vault';
import {Store,Conflict,encode,type Document} from '../worker/store';
import {StateRepository,HISTORY_TABLES,type Write} from '../worker/state-repository';

const classId='reset-all-fixture',statePath=`classes/${classId}/private/state`,pepper='synthetic-reset-pepper-'.repeat(3);
const accountPath=async(no:string)=>`classes/${classId}/pinAccounts/${await digest(classId+':'+no)}`;
const registryPath=async(uid:string)=>`classes/${classId}/pushUsers/${await digest(uid)}`;
class MemoryStore extends Store{
 docs=new Map<string,Document>();reads:string[]=[];commits:Write[][]=[];sequence=0;beforeCommit:(()=>void)|undefined;
 constructor(){super('demo-reset-all',async()=>{throw Error('No external services');});const state=seed();for(const table of HISTORY_TABLES)state[table]=[];this.set(statePath,state);}
 set(path:string,value:unknown){this.docs.set(path,{name:`${this.base.slice(this.base.indexOf('projects/'))}/${path}`,fields:encode(value).mapValue.fields,updateTime:String(++this.sequence)});}
 read(path:string){return this.value(this.docs.get(path)||null);}
 state(){return this.read(statePath) as State;}
 override async get(path:string){this.reads.push(path);return structuredClone(this.docs.get(path)||null);}
 override async getMany(paths:string[]){return Promise.all(paths.map(path=>this.get(path)));}
 override async put(writes:Write[]){
  const hook=this.beforeCommit;this.beforeCommit=undefined;hook?.();
  for(const write of writes){const current=this.docs.get(write.path);if(write.previous?current?.updateTime!==write.previous.updateTime:!!current)throw new Conflict();}
  for(const write of writes)this.set(write.path,write.value);this.commits.push(structuredClone(writes));
 }
 override async request(url:string){assert.ok(url.endsWith(':runQuery'),'Synthetic fixture blocks Auth and external transport');return Response.json([]);}
 records(table:string){return [...this.docs].filter(([path])=>path.includes(`/history_${table}/`)).map(([,doc])=>this.value(doc).record);}
}
function roster(state:State):StudentPasswordResetInput{return {students:state.members.filter(member=>member.role==='student'&&member.deletedAt===undefined).map(member=>({uid:member.id,version:member.profileVersion??1,previousStudentNo:member.studentNo}))};}
async function fixture(mixed=true){
 const store=new MemoryStore(),repository=new StateRepository(store,classId),state=store.state();
 state.members.push({id:'student3',studentNo:'01103',name:'Deleted fixture',role:'student',active:false,deletedAt:1234});store.set(statePath,state);
 for(const [uid,no,salt] of [['student1','01101','a'],['student2','01102','b'],['student3','01103','c']]){
  store.set(await accountPath(no),{uid,studentNo:no,active:uid!=='student3',scheme:'firebase-password-v1',salt:salt.repeat(32),authEmail:`${uid}@students.wooriban-2027.invalid`,version:1,createdAt:1000});
  store.set(await registryPath(uid),{devices:[{deviceId:'fixture-'+uid,token:'synthetic-token'}],updatedAt:1000});
 }
 if(mixed){
  await changeStudentPassword(repository,'teacher',{uid:'student2',version:1,previousStudentNo:'01102',newPin:'9753'},'prior-selected-change',pepper,1500);
  const current=store.state();current.members.find(member=>member.id==='student2')!.active=false;store.set(statePath,current);
 }
 store.commits=[];store.reads=[];return {store,repository,input:roster(store.state())};
}
function copyDocs(store:MemoryStore){return structuredClone([...store.docs]);}

test('reset-all input allows a complete bounded snapshot only and canonicalizes order without mutation',()=>{
 assert.equal(RESET_STUDENT_PIN,'0000');
 const input={students:[{uid:'second',version:2,previousStudentNo:'0002'},{uid:'first',version:1,previousStudentNo:'0001'}]},before=structuredClone(input);
 validateStudentPasswordResetInput(input);assert.deepEqual(canonicalStudentPasswordResetInput(input).students.map(row=>row.uid),['first','second']);assert.deepEqual(input,before);
 const one={uid:'student1',version:1,previousStudentNo:'01101'};
 for(const raw of [null,[],{}, {students:[]},{students:[one],newPin:'1111'},{students:[one,one]},{students:[one,{...one,uid:'student2'}]},{students:[{...one,uid:'bad/uid'}]},{students:[{...one,version:0}]},{students:[{...one,version:2147483647}]},{students:[{...one,previousStudentNo:1101}]},{students:[{...one,loginRevision:'a'.repeat(64)}]},{students:Array.from({length:61},(_,i)=>({uid:'student'+i,version:1,previousStudentNo:String(i)}))}])assert.throws(()=>validateStudentPasswordResetInput(raw));
});

test('teacher reset atomically rotates all nondeleted legacy/v2 students to 0000, preserves inactive status and excludes teacher/deleted student',async()=>{
 const {store,repository,input}=await fixture(),before=structuredClone(store.state()),deletedAccount=store.read(await accountPath('01103')),deletedRegistry=store.read(await registryPath('student3'));
 const oldAccounts=await Promise.all(input.students.map(async target=>store.read(await accountPath(target.previousStudentNo))));
 await resetAllStudentPasswords(repository,'teacher',input,'all-reset',pepper,5000);
 assert.equal(store.commits.length,1);
 for(const [index,target] of input.students.entries()){
  const account=store.read(await accountPath(target.previousStudentNo)),old=oldAccounts[index],member=store.state().members.find(row=>row.id===target.uid)!;
  assert.equal(account.scheme,STUDENT_PIN_V2);assert.equal(account.uid,old.uid);assert.equal(account.authEmail,old.authEmail);assert.equal(account.createdAt,old.createdAt);assert.equal(account.version,old.version+1);
  assert.equal(account.active,before.members.find(row=>row.id===target.uid)!.active);assert.equal(member.active,account.active);assert.equal(member.profileVersion,target.version+1);assert.equal(member.loginRevision,account.loginRevision);
  assert.equal(await verifyStudentPinV2('0000',pepper,{...account,active:true},target.uid),true);assert.equal(await verifyStudentPinV2('9753',pepper,{...account,active:true},target.uid),false);
  assert.equal(await openStudentPin(classId,account,store.read(await studentPinVaultPath(classId,target.uid)),pepper),'0000');
  assert.deepEqual(store.read(await registryPath(target.uid)),{devices:[],updatedAt:5000});
 }
 assert.deepEqual(store.state().members.find(row=>row.id==='teacher'),before.members.find(row=>row.id==='teacher'));
 assert.deepEqual(store.state().members.find(row=>row.id==='student3'),before.members.find(row=>row.id==='student3'));
 assert.deepEqual(store.read(await accountPath('01103')),deletedAccount);assert.deepEqual(store.read(await registryPath('student3')),deletedRegistry);
 assert.deepEqual(store.state().plans,before.plans);assert.deepEqual(store.state().roles,before.roles);
 for(const writes of store.commits)for(const write of writes){
  const serialized=JSON.stringify(write.value);
  assert.doesNotMatch(serialized,/"0000"|\\"0000\\"|newPin|currentPin|synthetic-reset-pepper/);
  if(!write.path.includes('/pinAccounts/'))assert.doesNotMatch(serialized,/"verifier"|"salt"|"authEmail"/);
 }
 assert.equal(store.records('audits').filter(row=>row.action==='memberPasswordsReset').length,1);
});

test('reset-all exact retry is durable across roster order but changed targets under same key reject',async()=>{
 const {store,repository,input}=await fixture(false);await resetAllStudentPasswords(repository,'teacher',input,'same-key',pepper,2000);
 const docs=copyDocs(store),commits=store.commits.length;
 await resetAllStudentPasswords(repository,'teacher',{students:[...input.students].reverse()},'same-key',pepper,3000);assert.equal(store.commits.length,commits);assert.deepEqual(copyDocs(store),docs);
 await assert.rejects(resetAllStudentPasswords(repository,'teacher',{students:[{...input.students[0],version:2},input.students[1]]},'same-key',pepper,3000),/동일 요청/);
 assert.equal(store.commits.length,commits);
});

test('reset-all denies students and missing members before reading private accounts',async()=>{
 for(const actor of ['student1','student2','missing']){
  const {store,repository,input}=await fixture(false),before=copyDocs(store);
  await assert.rejects(resetAllStudentPasswords(repository,actor,input,'denied',pepper),/교사|활성 학급/);
  assert.equal(store.reads.some(path=>path.includes('/pinAccounts/')||path.includes('/studentPinVault/')),false);assert.deepEqual(copyDocs(store),before);
 }
});

test('reset-all rejects incomplete, extra, stale, renamed or archived roster snapshots with zero credential writes',async()=>{
 for(const alteration of ['missing-target','extra-target','stale-version','renamed-number','new-student','archived-target']){
  const {store,repository,input}=await fixture(false);
  if(alteration==='missing-target')input.students.pop();
  if(alteration==='extra-target')input.students.push({uid:'student3',version:1,previousStudentNo:'01103'});
  const state=store.state(),member=state.members.find(row=>row.id==='student1')!;
  if(alteration==='stale-version')member.profileVersion=2;
  if(alteration==='renamed-number')member.studentNo='99999';
  if(alteration==='new-student')state.members.push({id:'student4',studentNo:'01104',role:'student',active:true,name:'Fixture'});
  if(alteration==='archived-target'){member.active=false;member.deletedAt=500;}
  store.set(statePath,state);const before=copyDocs(store);
  await assert.rejects(resetAllStudentPasswords(repository,'teacher',input,'roster-'+alteration,pepper));assert.equal(store.commits.length,0);assert.deepEqual(copyDocs(store),before);
 }
});

test('one missing, malformed or revision-mismatched credential aborts the complete reset',async()=>{
 for(const alteration of ['missing','wrong-owner','bad-scheme','overflow','revision']){
  const {store,repository,input}=await fixture(),path=await accountPath('01102'),old=store.read(path);
  if(alteration==='missing')store.docs.delete(path);
  if(alteration==='wrong-owner')store.set(path,{...old,uid:'other'});
  if(alteration==='bad-scheme')store.set(path,{...old,scheme:'unknown'});
  if(alteration==='overflow')store.set(path,{...old,version:2147483647});
  if(alteration==='revision')store.set(path,{...old,loginRevision:'f'.repeat(64)});
  const before=copyDocs(store);await assert.rejects(resetAllStudentPasswords(repository,'teacher',input,'bad-'+alteration,pepper));assert.equal(store.commits.length,0);assert.deepEqual(copyDocs(store),before);
 }
});

test('concurrent roster or account changes retry safely without partial PIN resets',async()=>{
 for(const alteration of ['roster','account']){
  const {store,repository,input}=await fixture(false),path=await accountPath('01102'),oldFirst=structuredClone(store.read(await accountPath('01101')));
  store.beforeCommit=()=>{
   if(alteration==='roster'){const state=store.state();state.members.push({id:'student4',studentNo:'01104',name:'Concurrent fixture',role:'student',active:true});store.set(statePath,state);}
   else store.set(path,{...store.read(path),scheme:'unknown',version:2});
  };
  await assert.rejects(resetAllStudentPasswords(repository,'teacher',input,'concurrent-'+alteration,pepper));assert.equal(store.commits.length,0);assert.deepEqual(store.read(await accountPath('01101')),oldFirst);
 }
});

test('reset-all revokes old student session revisions while preserving teacher access',async()=>{
 const {store,repository,input}=await fixture(false),oldStudentRepo=new StateRepository(store,classId,{uid:'student1'});
 await oldStudentRepo.readState('student1');await resetAllStudentPasswords(repository,'teacher',input,'revoke-all',pepper,5000);
 await assert.rejects(oldStudentRepo.readState('student1'),/다시 로그인/);
 const account=store.read(await accountPath('01101')),fresh=new StateRepository(store,classId,{uid:'student1',loginRevision:account.loginRevision});
 assert.equal((await fresh.readState('student1')).members.find(row=>row.id==='student1')!.active,true);assert.equal((await repository.readState('teacher')).members.find(row=>row.id==='teacher')!.active,true);
});

test('reset-all remains a single bounded commit for sixty students',async()=>{
 const {store,repository}=await fixture(false),state=store.state();state.members=state.members.filter(member=>member.role==='teacher');
 for(let i=1;i<=60;i++){
  const uid='fixture'+i,no=String(i).padStart(5,'0');state.members.push({id:uid,studentNo:no,name:'Synthetic '+i,role:'student',active:i%2===1});
  store.set(await accountPath(no),{uid,studentNo:no,active:true,scheme:'firebase-password-v1',salt:'a'.repeat(32),authEmail:`${uid}@students.wooriban-2027.invalid`,version:1,createdAt:1000});store.set(await registryPath(uid),{devices:[{deviceId:'fixture',token:'synthetic'}],updatedAt:1000});
 }
 store.set(statePath,state);store.commits=[];await resetAllStudentPasswords(repository,'teacher',roster(state),'sixty',pepper,6000);
 assert.equal(store.commits.length,1);assert.ok(store.commits[0].length<=500);assert.equal(store.commits[0].filter(write=>write.path.includes('/pinAccounts/')).length,60);assert.equal(store.commits[0].filter(write=>write.path.includes('/studentPinVault/')).length,60);
});
