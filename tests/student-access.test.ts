import test from 'node:test';import assert from 'node:assert/strict';
import {seed} from '../src/seed';import type {State} from '../src/domain';
import {changeStudentAccess} from '../worker/student-access';
import {resetAllStudentPasswords} from '../worker/student-password-reset';
import {verifyStudentPinV2} from '../worker/student-password';
import {studentPinVaultPath,openStudentPin} from '../worker/student-pin-vault';
import {digest} from '../worker/credentials';
import {pushRegistryPath} from '../worker/push';
import {StateRepository,HISTORY_TABLES,type Write} from '../worker/state-repository';
import {Store,Conflict,encode,type Document} from '../worker/store';

const classId='student-access-test',statePath=`classes/${classId}/private/state`,pepper='synthetic-student-access-only-pepper-'.repeat(3);
class MemoryStore extends Store{
 docs=new Map<string,Document>();reads:string[]=[];commits:Write[][]=[];sequence=0;beforeCommit:(()=>void)|undefined;
 constructor(){super('demo-student-access',async()=>{throw Error('Real transport is forbidden');});const s=seed();for(const t of HISTORY_TABLES)s[t]=[];this.set(statePath,s);}
 set(path:string,value:unknown){this.docs.set(path,{name:`projects/demo-student-access/databases/(default)/documents/${path}`,fields:encode(value).mapValue.fields,updateTime:String(++this.sequence)});}
 read(path:string){return this.value(this.docs.get(path)??null);}
 main(){return this.read(statePath) as State;}
 override async get(path:string){this.reads.push(path);return structuredClone(this.docs.get(path)??null);}
 override async getMany(paths:string[]){return Promise.all(paths.map(path=>this.get(path)));}
 override async put(writes:Write[]){const hook=this.beforeCommit;this.beforeCommit=undefined;hook?.();for(const w of writes){const d=this.docs.get(w.path);if(w.previous?d?.updateTime!==w.previous.updateTime:!!d)throw new Conflict();}for(const w of writes)this.set(w.path,w.value);this.commits.push(structuredClone(writes));}
 override async request(url:string){assert.ok(url.endsWith(':runQuery'),'No external services');return Response.json([]);}
}
async function fixture(){
 const store=new MemoryStore(),repo=new StateRepository(store,classId),paths=new Map<string,string>();
 for(const member of store.main().members.filter(m=>m.role==='student')){
  const path=`classes/${classId}/pinAccounts/${await digest(classId+':'+member.studentNo)}`;paths.set(member.id,path);
  store.set(path,{uid:member.id,studentNo:member.studentNo,active:true,scheme:'firebase-password-v1',salt:'a'.repeat(32),authEmail:`${member.id}@students.wooriban-2027.invalid`,version:1,createdAt:100});
 }
 const registry=await pushRegistryPath(classId,'student1');store.set(registry,{devices:[{deviceId:'synthetic-device',token:'synthetic-token'}],updatedAt:100});return {store,repo,path:paths.get('student1')!,registry,paths};
}
const snapshot=(s:State)=>({students:s.members.filter(m=>m.role==='student'&&m.deletedAt===undefined).map(m=>({uid:m.id,version:m.profileVersion??1,previousStudentNo:m.studentNo}))});
const target=(store:MemoryStore)=>store.main().members.find(m=>m.id==='student1')!;
const change=(repo:StateRepository,active:boolean,key:string,now=1000)=>changeStudentAccess(repo,'teacher',{uid:'student1',active,delegations:['cleaning']},key,now);

test('activation changes atomically synchronize legacy credentials and delivery without changing PIN identity',async()=>{
 const {store,repo,path,registry}=await fixture(),old=structuredClone(store.read(path));
 await change(repo,false,'disable');assert.equal(store.commits.length,1);assert.equal(target(store).active,false);assert.equal(target(store).profileVersion,2);assert.match(target(store).loginRevision,/^[a-f0-9]{64}$/);const first=target(store).loginRevision;
 assert.deepEqual(store.read(path),{...old,active:false,version:2,updatedAt:1000});assert.deepEqual(store.read(registry).devices,[]);
 assert.ok([statePath,path,registry].every(p=>store.commits[0].some(w=>w.path===p)));
 await change(repo,true,'enable',2000);assert.equal(target(store).active,true);assert.equal(target(store).profileVersion,3);assert.notEqual(target(store).loginRevision,first);assert.equal(store.read(path).active,true);assert.equal(store.read(path).version,3);
 for(const field of ['uid','studentNo','scheme','salt','authEmail','createdAt'])assert.equal(store.read(path)[field],old[field]);
});

test('inactive reset then reactivation preserves the new 0000 PIN and encrypted vault while rejecting old sessions',async()=>{
 const {store,repo,path,registry}=await fixture();await change(repo,false,'disable');
 await resetAllStudentPasswords(repo,'teacher',snapshot(store.main()),'reset-all',pepper,2000);
 const inactive=structuredClone(target(store)),account=structuredClone(store.read(path)),vaultPath=await studentPinVaultPath(classId,'student1'),vault=structuredClone(store.read(vaultPath));
 assert.equal(account.active,false);assert.equal(account.scheme,'pin-hmac-v2');assert.equal(await verifyStudentPinV2('0000',pepper,account),false);
 await change(repo,true,'enable',3000);const active=target(store),reactivated=store.read(path);
 assert.equal(active.active,true);assert.equal(reactivated.active,true);assert.equal(reactivated.loginRevision,active.loginRevision);assert.notEqual(active.loginRevision,inactive.loginRevision);
 assert.equal(await verifyStudentPinV2('0000',pepper,reactivated),true);assert.equal(await verifyStudentPinV2('2468',pepper,reactivated),false);
 for(const field of ['uid','studentNo','scheme','salt','authEmail','verifier','createdAt'])assert.equal(reactivated[field],account[field]);
 assert.deepEqual(store.read(vaultPath),vault);assert.equal(await openStudentPin(classId,reactivated,vault,pepper),'0000');assert.deepEqual(store.read(registry).devices,[]);
 await assert.rejects(new StateRepository(store,classId,{uid:'student1',loginRevision:inactive.loginRevision}).readState('student1'),/다시 로그인/);
 assert.equal((await new StateRepository(store,classId,{uid:'student1',loginRevision:active.loginRevision}).readState('student1')).members.find(m=>m.id==='student1')?.active,true);
});

test('permission-only edits do not rotate credentials, revisions, profile version or delivery',async()=>{
 const {store,repo,path,registry}=await fixture(),before=structuredClone(target(store)),account=structuredClone(store.read(path)),delivery=structuredClone(store.read(registry));
 await change(repo,true,'delegate');assert.deepEqual(target(store),{...before,delegations:['cleaning']});assert.deepEqual(store.read(path),account);assert.deepEqual(store.read(registry),delivery);assert.equal(store.commits.length,1);assert.ok(!store.commits[0].some(w=>[path,registry].includes(w.path)));assert.ok(!store.reads.some(p=>[path,registry].includes(p)));
});

test('replayed state changes are idempotent and changed payload with the same key is refused',async()=>{
 const {store,repo}=await fixture();await change(repo,false,'same');const after=structuredClone(store.main()),count=store.commits.length;store.reads=[];
 assert.equal((await change(repo,false,'same',2000)).duplicate,true);assert.equal(store.commits.length,count);assert.deepEqual(store.main(),after);assert.ok(!store.reads.some(p=>p.includes('/pinAccounts/')));
 await assert.rejects(change(repo,true,'same',2000),/동일 요청/);assert.equal(store.commits.length,count);
});

test('invalid, unauthorized, deleted and teacher targets fail before private credential reads',async()=>{
 for(const [actor,raw] of [['student1',{uid:'student1',active:false,delegations:[]}],['teacher',{uid:'teacher',active:false,delegations:[]}],['teacher',{uid:'student1',active:false,delegations:[],loginRevision:'a'.repeat(64)}],['teacher',{uid:'student1',active:false,delegations:['unknown']}]] as const){
  const {store,repo}=await fixture(),before=structuredClone(store.main());await assert.rejects(changeStudentAccess(repo,actor,raw,'deny'));assert.deepEqual(store.main(),before);assert.equal(store.commits.length,0);assert.ok(!store.reads.some(p=>p.includes('/pinAccounts/')));
 }
 const {store,repo}=await fixture(),s=store.main();s.members.find(m=>m.id==='student1')!.deletedAt=1;store.set(statePath,s);await assert.rejects(change(repo,false,'deleted'),/학생정보/);assert.equal(store.commits.length,0);assert.ok(!store.reads.some(p=>p.includes('/pinAccounts/')));
});

test('missing, foreign or mismatched v2 credentials cannot partially change class state or delivery',async()=>{
 for(const mode of ['missing','foreign','revision'] as const){const {store,repo,path,registry}=await fixture();
  if(mode==='missing')store.docs.delete(path);else if(mode==='foreign')store.set(path,{...store.read(path),uid:'student2'});else store.set(path,{...store.read(path),scheme:'pin-hmac-v2',verifier:'b'.repeat(64),loginRevision:'c'.repeat(64)});
  const state=structuredClone(store.main()),account=structuredClone(store.read(path)),delivery=structuredClone(store.read(registry));await assert.rejects(change(repo,false,'bad-'+mode),/로그인 정보/);assert.deepEqual(store.main(),state);assert.deepEqual(store.read(path),account);assert.deepEqual(store.read(registry),delivery);assert.equal(store.commits.length,0);
 }
});

test('concurrent rename or activation does not apply a stale class/account update',async()=>{
 for(const mode of ['rename','active'] as const){const {store,repo,path,registry}=await fixture(),old=structuredClone(store.read(path)),delivery=structuredClone(store.read(registry));
  store.beforeCommit=()=>{const s=store.main(),member=s.members.find(m=>m.id==='student1')!;if(mode==='rename')member.studentNo='09999';else member.active=false;store.set(statePath,s);};
  await assert.rejects(change(repo,false,'race-'+mode),/변경/);assert.equal(store.commits.length,0);assert.deepEqual(store.read(path),old);assert.deepEqual(store.read(registry),delivery);
 }
});

test('a composed side-effect failure leaves membership, credentials and delivery untouched',async()=>{
 const {store,repo,path,registry}=await fixture(),state=structuredClone(store.main()),account=structuredClone(store.read(path)),delivery=structuredClone(store.read(registry));
 await assert.rejects(changeStudentAccess(repo,'teacher',{uid:'student1',active:false,delegations:[]},'effect',1000,{plan:()=>{throw Error('Synthetic failure');}}),/Synthetic failure/);
 assert.deepEqual(store.main(),state);assert.deepEqual(store.read(path),account);assert.deepEqual(store.read(registry),delivery);assert.equal(store.commits.length,0);
});
