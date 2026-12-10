import test from 'node:test';
import assert from 'node:assert/strict';
import type {State} from '../src/domain';
import {seed} from '../src/seed';
import {digest} from '../worker/credentials';
import {pushRegistryPath} from '../worker/push';
import {changeStudentMembership} from '../worker/student-membership';
import {HISTORY_TABLES,StateRepository,type Write} from '../worker/state-repository';
import {Store,Conflict,encode,type Document} from '../worker/store';

const classId='membership-test',statePath=`classes/${classId}/private/state`;
const payload={uid:'student1',version:1,previousStudentNo:'01101'};
const pinPath=async()=>`classes/${classId}/pinAccounts/${await digest(classId+':01101')}`;
const rawState=()=>{const state=seed();for(const table of HISTORY_TABLES)state[table]=[];return state;};

/** Every read and write stays in memory; attempts at any real service fail. */
class MemoryStore extends Store {
 docs=new Map<string,Document>();reads:string[]=[];commits:Write[][]=[];sequence=0;beforeCommit:(()=>void)|null=null;
 constructor(){super('demo-membership',async()=>{throw Error('No external authorization');});this.set(statePath,rawState());}
 set(path:string,value:unknown){this.docs.set(path,{name:`projects/demo-membership/databases/(default)/documents/${path}`,fields:encode(value).mapValue.fields,updateTime:String(++this.sequence)});}
 read(path:string){return this.value(this.docs.get(path)??null);}
 main(){return this.read(statePath) as State;}
 override async get(path:string){this.reads.push(path);return structuredClone(this.docs.get(path)??null);}
 override async getMany(paths:string[]){return Promise.all(paths.map(path=>this.get(path)));}
 override async put(writes:Write[]){
  const hook=this.beforeCommit;this.beforeCommit=null;hook?.();
  for(const write of writes){const current=this.docs.get(write.path);if(write.previous?current?.updateTime!==write.previous.updateTime:!!current)throw new Conflict();}
  for(const write of writes)this.set(write.path,write.value);
  this.commits.push(structuredClone(writes));
 }
 override async request(url:string){assert.ok(url.endsWith(':runQuery'),'No Auth, PIN or other real service is allowed');return Response.json([]);}
 credentialReads(){return this.reads.filter(path=>path.includes('/pinAccounts/'));}
 records(table:string){return [...this.docs.entries()].filter(([path])=>path.startsWith(`classes/${classId}/history_${table}/`)).map(([,document])=>this.value(document).record);}
}

async function fixture(scheme:'firebase-password-v1'|'pin-hmac-v2'='firebase-password-v1'){
 const store=new MemoryStore(),path=await pinPath(),registryPath=await pushRegistryPath(classId,'student1');
 const account={uid:'student1',studentNo:'01101',active:true,scheme,salt:'a'.repeat(32),authEmail:'student1@students.wooriban-2027.invalid',version:1,createdAt:100,...(scheme==='pin-hmac-v2'?{verifier:'c'.repeat(64),loginRevision:'b'.repeat(64)}:{})};
 if(scheme==='pin-hmac-v2'){const state=store.main();state.members.find(member=>member.id==='student1')!.loginRevision=account.loginRevision;store.set(statePath,state);}
 store.set(path,account);store.set(registryPath,{devices:[{deviceId:'synthetic-device',token:'synthetic-token-only'}],updatedAt:100});
 return {store,path,registryPath,account,repository:new StateRepository(store,classId)};
}

test('archive commits the class, existing login mapping and delivery purge together and preserves history',async()=>{
 const {store,path,registryPath,account,repository}=await fixture(),state=store.main();
 const history={id:'historical-exam',uid:'student1',name:'과거 학생 이름',typeName:'과거 종목',status:'approved',at:50};
 state.exams=[history];store.set(statePath,state);const other=structuredClone(state.members.find(member=>member.id==='student2'));
 await changeStudentMembership(repository,'teacher','memberDelete',payload,'archive',1000);
 assert.equal(store.commits.length,1);const paths=store.commits[0].map(write=>write.path);
 for(const wanted of [statePath,path,registryPath])assert.ok(paths.includes(wanted));
 const student=store.main().members.find(member=>member.id==='student1')!;
 assert.equal(student.active,false);assert.equal(student.deletedAt,1000);assert.equal(student.profileVersion,2);assert.match(student.loginRevision,/^[a-f0-9]{64}$/);
 assert.deepEqual(store.main().members.find(member=>member.id==='student2'),other);
 assert.deepEqual(store.read(path),{...account,active:false,version:2,updatedAt:1000});
 assert.deepEqual(store.read(registryPath),{devices:[],updatedAt:1000});
 assert.deepEqual(store.records('exams'),[history]);
 assert.equal(store.main().members.length,3);assert.ok(store.main().plans.every(plan=>!plan.assignments.includes('student1')));
 assert.ok(store.main().roles.every(role=>!role.uids.includes('student1')));
});

test('the exact archive retry returns its receipt without another credential read or write',async()=>{
 const {store,repository}=await fixture();
 await changeStudentMembership(repository,'teacher','memberDelete',payload,'same-request',1000);
 const commits=store.commits.length;store.reads=[];
 const result=await changeStudentMembership(repository,'teacher','memberDelete',payload,'same-request',2000);
 assert.equal(result.duplicate,true);assert.equal(store.commits.length,commits);assert.equal(store.credentialReads().length,0);
 await assert.rejects(changeStudentMembership(repository,'teacher','memberDelete',{...payload,previousStudentNo:'01102'},'same-request',2000),/동일 요청/);
 assert.equal(store.commits.length,commits);assert.equal(store.credentialReads().length,0);
});

test('unauthorized or stale archive requests fail before reading credentials or writing',async()=>{
 for(const [actor,input] of [['student1',payload],['student2',payload],['teacher',{...payload,version:2}],['teacher',{...payload,previousStudentNo:'09999'}],['teacher',{...payload,uid:'teacher'}]] as const){
  const {store,repository}=await fixture(),before=structuredClone(store.main());
  await assert.rejects(changeStudentMembership(repository,actor,'memberDelete',input,'reject',1000));
  assert.deepEqual(store.main(),before);assert.equal(store.commits.length,0);assert.equal(store.credentialReads().length,0);
 }
 const {store,repository}=await fixture();
 await assert.rejects(changeStudentMembership(repository,'teacher','memberDelete',{...payload,loginRevision:'d'.repeat(64)},'untrusted-revision',1000),/허용되지/);
 assert.equal(store.commits.length,0);assert.equal(store.credentialReads().length,0);
});

test('a missing or foreign credential mapping rejects the complete change and leaves delivery enabled',async()=>{
 for(const mode of ['missing','foreign'] as const){
  const {store,path,registryPath,account,repository}=await fixture(),before=structuredClone(store.main()),registry=structuredClone(store.read(registryPath));
  if(mode==='missing')store.docs.delete(path);else store.set(path,{...account,uid:'student2'});
  const credential=structuredClone(store.read(path));
  await assert.rejects(changeStudentMembership(repository,'teacher','memberDelete',payload,'bad-mapping',1000),/로그인 정보/);
  assert.equal(store.commits.length,0);assert.deepEqual(store.main(),before);assert.deepEqual(store.read(path),credential);assert.deepEqual(store.read(registryPath),registry);
 }
});

test('a failed composed effect cannot archive the student or purge any credential or delivery record',async()=>{
 const {store,path,registryPath,repository}=await fixture(),before=structuredClone(store.main()),account=structuredClone(store.read(path)),registry=structuredClone(store.read(registryPath));
 await assert.rejects(changeStudentMembership(repository,'teacher','memberDelete',payload,'failed-effect',1000,{plan:()=>{throw Error('Synthetic effect refused');}}),/Synthetic effect/);
 assert.equal(store.commits.length,0);assert.deepEqual(store.main(),before);assert.deepEqual(store.read(path),account);assert.deepEqual(store.read(registryPath),registry);
});

test('a concurrent profile edit makes the archive stale on CAS retry without deactivating the account',async()=>{
 const {store,path,registryPath,account,repository}=await fixture(),registry=structuredClone(store.read(registryPath));
 store.beforeCommit=()=>{const current=store.main(),member=current.members.find(member=>member.id==='student1')!;member.name='동시 수정 이름';member.profileVersion=2;store.set(statePath,current);};
 await assert.rejects(changeStudentMembership(repository,'teacher','memberDelete',payload,'racing-archive',1000),/변경/);
 assert.equal(store.commits.length,0);const student=store.main().members.find(member=>member.id==='student1')!;
 assert.equal(student.name,'동시 수정 이름');assert.equal(student.active,true);assert.equal(student.deletedAt,undefined);
 assert.deepEqual(store.read(path),account);assert.deepEqual(store.read(registryPath),registry);assert.equal(store.credentialReads().length,1);
});

test('delete and restore keep both PIN schemes and existing Firebase identity while rotating the app session',async()=>{
 for(const scheme of ['firebase-password-v1','pin-hmac-v2'] as const){
  const {store,path,registryPath,account,repository}=await fixture(scheme);
  await changeStudentMembership(repository,'teacher','memberDelete',payload,'delete',1000);
  const deleted=store.main().members.find(member=>member.id==='student1')!,deletedRevision=deleted.loginRevision;
  await changeStudentMembership(repository,'teacher','memberRestore',{...payload,version:2},'restore',2000);
  const member=store.main().members.find(member=>member.id==='student1')!,restored=store.read(path);
  assert.equal(member.active,true);assert.equal(member.deletedAt,undefined);assert.equal(member.profileVersion,3);assert.notEqual(member.loginRevision,deletedRevision);
  for(const field of ['uid','studentNo','scheme','salt','authEmail','createdAt','verifier'] as const)assert.equal(restored[field],account[field]);
  assert.equal(restored.active,true);assert.equal(restored.version,3);assert.equal(restored.updatedAt,2000);
  if(scheme==='pin-hmac-v2')assert.equal(restored.loginRevision,member.loginRevision);
  assert.deepEqual(member.delegations,[]);assert.deepEqual(store.read(registryPath),{devices:[],updatedAt:2000});
  assert.equal(store.main().members.length,3);assert.equal(store.commits.length,2);
 }
});
