import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../src/seed';
import type {State} from '../src/domain';
import {validateStudentPasswordInput} from '../src/student-password';
import {changeStudentPassword,studentCredential,verifyStudentPinV2,STUDENT_PIN_V2} from '../worker/student-password';
import {digest,pinPassword} from '../worker/credentials';
import {Store,Conflict,encode,type Document} from '../worker/store';
import {HISTORY_TABLES,StateRepository,type Write} from '../worker/state-repository';

const classId='password-test',statePath=`classes/${classId}/private/state`,pepper='synthetic-password-pepper-'.repeat(3);
const pinPath=async(no='01101')=>`classes/${classId}/pinAccounts/${await digest(classId+':'+no)}`;
const registryPath=async()=>`classes/${classId}/pushUsers/${await digest('student1')}`;
const payload=(newPin='9876',version=1)=>({uid:'student1',version,previousStudentNo:'01101',newPin});

class MemoryStore extends Store {
 docs=new Map<string,Document>();reads:string[]=[];commits:Write[][]=[];sequence=0;beforeCommit:(()=>void)|undefined;
 constructor(){super('demo-password-project',async()=>{throw Error('No external access');});const state=seed();for(const table of HISTORY_TABLES)state[table]=[];this.set(statePath,state);}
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
 override async request(url:string){assert.ok(url.endsWith(':runQuery'),'Synthetic tests cannot access Auth or production services');return Response.json([]);}
 records(table:string){return [...this.docs.entries()].filter(([path])=>path.includes(`/history_${table}/`)).map(([,doc])=>this.value(doc).record);}
}
async function fixture(){
 const store=new MemoryStore(),account={uid:'student1',studentNo:'01101',active:true,scheme:'firebase-password-v1',salt:'a'.repeat(32),authEmail:'student1@students.wooriban-2027.invalid',version:1,createdAt:1234};
 store.set(await pinPath(),account);store.set(await registryPath(),{devices:[{deviceId:'synthetic-device',token:'synthetic-token'}],updatedAt:500});
 return {store,account,repository:new StateRepository(store,classId)};
}

test('teacher changes only the selected application PIN and commits verifier, revision and push removal atomically',async()=>{
 const {store,account,repository}=await fixture(),before=structuredClone(store.state()),oldDerived=await pinPassword('2468',pepper,account.salt);
 await changeStudentPassword(repository,'teacher',payload(),'change-one',pepper,5000);
 const changed=store.read(await pinPath()),member=store.state().members.find(m=>m.id==='student1')!;
 assert.equal(changed.scheme,STUDENT_PIN_V2);assert.equal(changed.uid,account.uid);assert.equal(changed.authEmail,account.authEmail);assert.equal(changed.createdAt,account.createdAt);assert.equal(changed.version,2);
 assert.equal(member.profileVersion,2);assert.equal(member.loginRevision,changed.loginRevision);assert.equal(await verifyStudentPinV2('9876',pepper,changed,'student1'),true);assert.equal(await verifyStudentPinV2('2468',pepper,changed,'student1'),false);
 assert.equal(await verifyStudentPinV2('9876',pepper,changed,'student2'),false);assert.equal(await verifyStudentPinV2('9876','different-pepper-'.repeat(3),changed,'student1'),false);
 assert.deepEqual(store.read(await registryPath()),{devices:[],updatedAt:5000});assert.equal(store.commits.length,1);
 assert.deepEqual(store.state().members.find(m=>m.id==='student2'),before.members.find(m=>m.id==='student2'));assert.deepEqual(store.state().plans,before.plans);
 assert.equal(await pinPassword('2468',pepper,account.salt),oldDerived,'The existing Firebase password derivation was never changed');
 const publicWrites=store.commits[0].filter(write=>!write.path.includes('/pinAccounts/'));
 assert.doesNotMatch(JSON.stringify(publicWrites),/"newPin"|\\"newPin\\"|"9876"|"verifier"|"salt"|"authEmail"/);
 assert.doesNotMatch(JSON.stringify(store.records('audits')),/"newPin"|\\"newPin\\"|"9876"|\\"9876\\"|"verifier"|"salt"/);
});

test('exact retry is durable and changed PIN or student under the same request key is rejected',async()=>{
 const {store,repository}=await fixture();await changeStudentPassword(repository,'teacher',payload(),'retry',pepper,1000);
 const first=structuredClone(store.read(await pinPath())),commits=store.commits.length;
 await changeStudentPassword(repository,'teacher',payload(),'retry',pepper,2000);assert.equal(store.commits.length,commits);assert.deepEqual(store.read(await pinPath()),first);
 await assert.rejects(changeStudentPassword(repository,'teacher',payload('1234'),'retry',pepper,2000),/동일 요청/);
 await assert.rejects(changeStudentPassword(repository,'teacher',{...payload(),uid:'student2'},'retry',pepper,2000),/동일 요청/);
 assert.equal(store.commits.length,commits);
});

test('student callers, stale snapshots, inactive students and missing mappings cannot change credentials',async()=>{
 for(const actor of ['student1','student2','missing']){
  const {store,repository}=await fixture();await assert.rejects(changeStudentPassword(repository,actor,payload(),'denied',pepper),/교사|활성 학급/);assert.equal(store.commits.length,0);assert.equal(store.reads.some(path=>path.includes('/pinAccounts/')),false);
 }
 for(const alteration of ['stale','inactive','deleted','missing','wrong-owner','wrong-scheme']){
  const {store,repository}=await fixture(),state=store.state(),member=state.members.find(m=>m.id==='student1')!;
  if(alteration==='stale')member.profileVersion=2;
  if(alteration==='inactive')member.active=false;
  if(alteration==='deleted')member.deletedAt=1234;
  store.set(statePath,state);
  if(alteration==='missing')store.docs.delete(await pinPath());
  if(alteration==='wrong-owner')store.set(await pinPath(),{...store.read(await pinPath()),uid:'student2'});
  if(alteration==='wrong-scheme')store.set(await pinPath(),{...store.read(await pinPath()),scheme:'unknown'});
  await assert.rejects(changeStudentPassword(repository,'teacher',payload(),'bad-'+alteration,pepper));assert.equal(store.commits.length,0);
 }
});

test('client payload validation rejects secret-field injection and preserves four-digit leading zeros',()=>{
 validateStudentPasswordInput(payload('0001'));
 for(const input of [{...payload(),newPin:1234},{...payload(),newPin:'123'},{...payload(),newPin:'12345'},{...payload(),newPin:'１２３４'},{...payload(),newPin:' 1234'},{...payload(),version:0},{...payload(),previousStudentNo:1101},{...payload(),verifier:'forged'},{...payload(),loginRevision:'a'.repeat(64)}])assert.throws(()=>validateStudentPasswordInput(input));
});

test('name/number changes after PIN replacement preserve the verifier and its UID binding',async()=>{
 const {store,repository}=await fixture();await changeStudentPassword(repository,'teacher',payload('0001'),'replacement',pepper,1000);
 const before=structuredClone(store.read(await pinPath()));
 await repository.execute('teacher','memberProfile',{uid:'student1',name:'이름 변경',studentNo:'00101',previousStudentNo:'01101',version:2},'rename-after-reset',2000);
 const moved=store.read(await pinPath('00101'));
 for(const field of ['uid','salt','verifier','loginRevision','authEmail'])assert.equal(moved[field],before[field]);
 assert.equal(await verifyStudentPinV2('0001',pepper,moved,'student1'),true);assert.equal(store.read(await pinPath()).active,false);assert.equal(store.read(await pinPath()).verifier,undefined);
 await repository.execute('teacher','memberProfile',{uid:'student1',name:'다시 이름',studentNo:'01101',previousStudentNo:'00101',version:3},'correct-number-back',3000);
 const restored=store.read(await pinPath());for(const field of ['uid','salt','verifier','loginRevision','authEmail'])assert.equal(restored[field],before[field]);
 assert.equal(await verifyStudentPinV2('0001',pepper,restored,'student1'),true);
});

test('failed atomic effects and concurrent profile edits never leave a partial password change',async()=>{
 const first=await fixture();await assert.rejects(changeStudentPassword(first.repository,'teacher',payload(),'hook-fail',pepper,1000,{plan:()=>{throw Error('synthetic side effect failed');}}),/synthetic/);
 assert.equal(first.store.commits.length,0);assert.deepEqual(first.store.read(await pinPath()),first.account);
 const {store,account,repository}=await fixture();store.beforeCommit=()=>{const state=store.state(),member=state.members.find(m=>m.id==='student1')!;member.name='동시 수정';member.profileVersion=2;store.set(statePath,state);};
 await assert.rejects(changeStudentPassword(repository,'teacher',payload(),'profile-conflict',pepper,1000),/학생정보/);
 assert.equal(store.commits.length,0);assert.deepEqual(store.read(await pinPath()),account);assert.equal(store.state().members.find(m=>m.id==='student1')?.name,'동시 수정');assert.equal(store.read(await registryPath()).devices.length,1);
});

test('a later explicit replacement changes only the selected PIN and mismatched v2 metadata is rejected',async()=>{
 const {store,repository}=await fixture();await changeStudentPassword(repository,'teacher',payload('0001'),'one',pepper,1000);
 await changeStudentPassword(repository,'teacher',payload('5555',2),'two',pepper,2000);
 const next=store.read(await pinPath());assert.equal(next.version,3);assert.equal(await verifyStudentPinV2('5555',pepper,next),true);assert.equal(await verifyStudentPinV2('0001',pepper,next),false);
 const state=store.state();state.members.find(m=>m.id==='student1')!.loginRevision='f'.repeat(64);store.set(statePath,state);const commits=store.commits.length;
 await assert.rejects(changeStudentPassword(repository,'teacher',payload('6666',3),'mismatch',pepper,3000),/일치/);assert.equal(store.commits.length,commits);
 assert.throws(()=>studentCredential({...next,verifier:'invalid'},'student1','01101'));
});
