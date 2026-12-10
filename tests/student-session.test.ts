import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../src/seed';
import type {State} from '../src/domain';
import {Store,Conflict,encode,type Document} from '../worker/store';
import {StateRepository,HISTORY_TABLES,type Write} from '../worker/state-repository';
import {assertLoginRevision,StudentSessionError} from '../worker/student-session';
import {updatePushDevice,pushRegistryPath} from '../worker/push';
import {sendOwnPushTest,PushTestError} from '../worker/push-test';

const first='a'.repeat(64),second='b'.repeat(64),statePath='classes/test/private/state';
const deviceId='00000000-0000-4000-8000-000000000001';
function fixture(revision:string|undefined=first){
 const state=seed();for(const table of HISTORY_TABLES)state[table]=[];
 if(revision!==undefined)state.members.find(member=>member.id==='student1')!.loginRevision=revision;
 return state;
}
class MemoryStore extends Store {
 docs=new Map<string,Document>();reads:string[]=[];queries=0;commits=0;attempts=0;sequence=0;beforeCommit:(()=>void)|null=null;
 constructor(state=fixture()){super('demo-student-session',async()=>{throw Error('No live credentials');});this.set(statePath,state);}
 set(path:string,value:unknown){this.docs.set(path,{name:`projects/${this.project}/databases/(default)/documents/${path}`,fields:encode(value).mapValue.fields,updateTime:String(++this.sequence)});}
 main(){return this.value(this.docs.get(statePath)!) as State;}
 rotate(revision:string){const state=this.main();state.members.find(member=>member.id==='student1')!.loginRevision=revision;this.set(statePath,state);}
 override async get(path:string){this.reads.push(path);return structuredClone(this.docs.get(path)||null);}
 override async getMany(paths:string[]){return Promise.all(paths.map(path=>this.get(path)));}
 override async put(writes:Write[]){
  this.attempts++;const hook=this.beforeCommit;this.beforeCommit=null;hook?.();
  for(const write of writes){const current=this.docs.get(write.path);if(write.previous?current?.updateTime!==write.previous.updateTime:!!current)throw new Conflict();}
  for(const write of writes)this.set(write.path,write.value);this.commits++;
 }
 override async request(url:string,init:RequestInit={}){
  if(url.endsWith(':runQuery')){this.queries++;return Response.json([]);}
  assert.ok(url.endsWith(':commit'),'Session tests refuse every external service');
  this.attempts++;const hook=this.beforeCommit;this.beforeCommit=null;hook?.();
  const {writes}=JSON.parse(String(init.body));
  const path=(name:string)=>name.slice(name.indexOf('/documents/')+11);
  for(const write of writes){const current=this.docs.get(path(write.verify||write.update.name)),condition=write.currentDocument;if(condition&&(condition.exists===false?!!current:condition.updateTime!==current?.updateTime))throw new Conflict();}
  for(const write of writes)if(write.update)this.docs.set(path(write.update.name),{name:write.update.name,fields:write.update.fields,updateTime:String(++this.sequence)});
  this.commits++;return Response.json({});
 }
}

test('student session revision requires an exact string while legacy and teacher sessions remain compatible',()=>{
 const state=fixture();
 for(const revision of [undefined,null,second,123,{},first.toUpperCase()])assert.throws(()=>assertLoginRevision(state,'student1',revision),error=>error instanceof StudentSessionError&&error.status===401);
 assertLoginRevision(state,'student1',first);assertLoginRevision(state,'teacher',undefined);
 for(const malformed of ['',123,'a']){const corrupted=fixture();corrupted.members.find(member=>member.id==='student1')!.loginRevision=malformed;assert.throws(()=>assertLoginRevision(corrupted,'student1',malformed),StudentSessionError);}
 const legacy=fixture();delete legacy.members.find(member=>member.id==='student1')!.loginRevision;assertLoginRevision(legacy,'student1',undefined);
});

test('old sessions cannot read state, paged history or mutate state after a PIN change',async()=>{
 const store=new MemoryStore(),repository=new StateRepository(store,'test',{uid:'student1',loginRevision:second});
 await assert.rejects(repository.readState('student1'),StudentSessionError);
 await assert.rejects(repository.listHistory('student1','exams'),StudentSessionError);
 await assert.rejects(repository.execute('student1','preferences',{enabled:false},'old-token'),StudentSessionError);
 assert.equal(store.commits,0);assert.equal(store.queries,0);assert.ok(store.reads.every(path=>path===statePath));
});

test('a newly issued student session works without widening role or account scope',async()=>{
 const store=new MemoryStore(),repository=new StateRepository(store,'test',{uid:'student1',loginRevision:first});
 const state=await repository.readState('student1');assert.equal(state.members.find(member=>member.id==='student1')?.loginRevision,undefined);
 assert.deepEqual((await repository.listHistory('student1','exams')).records,[]);
 await repository.execute('student1','preferences',{enabled:false},'new-token');assert.equal(store.main().members.find(member=>member.id==='student1')?.notifications.enabled,false);
 await assert.rejects(repository.readState('student2'),StudentSessionError);
 await assert.rejects(repository.execute('student1','points',{uid:'student1',amount:1,reason:'forbidden'},'role'),/교사/);
});

test('a password reset during a command CAS rejects the stale session on retry without replaying its write',async()=>{
 const store=new MemoryStore(),repository=new StateRepository(store,'test',{uid:'student1',loginRevision:first});
 store.beforeCommit=()=>store.rotate(second);
 await assert.rejects(repository.execute('student1','preferences',{enabled:false},'racing-token'),StudentSessionError);
 assert.equal(store.attempts,1);assert.equal(store.commits,0);assert.equal(store.main().members.find(member=>member.id==='student1')?.notifications,undefined);
});

test('push registration checks the latest revision and repeats it after a state conflict',async()=>{
 const input={action:'register',deviceId,token:'synthetic-device-token-no-live-value'};
 const stale=new MemoryStore(fixture(second));
 await assert.rejects(updatePushDevice(stale,'test','student1',fixture(),input,true,1000000,first),StudentSessionError);assert.equal(stale.commits,0);
 const store=new MemoryStore();store.beforeCommit=()=>store.rotate(second);
 await assert.rejects(updatePushDevice(store,'test','student1',fixture(),input,true,1000000,first),StudentSessionError);assert.equal(store.attempts,1);assert.equal(store.commits,0);
 const path=await pushRegistryPath('test','student1');assert.equal(await store.get(path),null);
 await updatePushDevice(store,'test','student1',fixture(),input,true,1000001,second);assert.equal(store.commits,1);
});

test('student sessions never gain teacher self-test permission through a matching revision',async()=>{
 const store=new MemoryStore();let oauthCalls=0;
 await assert.rejects(sendOwnPushTest(store,'test','student1',fixture(),{action:'test',deviceId},async()=>{oauthCalls++;return 'never';},true,1000000,first),error=>error instanceof PushTestError&&error.status===403);
 assert.equal(oauthCalls,0);assert.equal(store.commits,0);
});
