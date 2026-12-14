import {test} from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../src/seed';
import {balance,expiry,type State} from '../src/domain';
import {Store,Conflict,encode,decode,type Document} from '../worker/store';
import {HISTORY_TABLES,StateRepository,type Write} from '../worker/state-repository';

/** Synthetic Firestore contract fixture; every transport method is in memory. */
class MemoryStore extends Store {
 docs=new Map<string,Document>();queries:string[]=[];version=0;conflicts=0;commits=0;
 constructor(state:State){super('demo-class-portal',async()=>'test-only');this.set('classes/test/private/state',state);}
 set(path:string,value:unknown){const document={name:`projects/demo-class-portal/databases/(default)/documents/${path}`,fields:encode(value).mapValue.fields,updateTime:String(++this.version)};this.docs.set(path,document);}
 override async get(path:string){return structuredClone(this.docs.get(path)||null);}
 override async getMany(paths:string[]){return Promise.all(paths.map(path=>this.get(path)));}
 override async put(writes:Write[]){
  if(this.conflicts>0){this.conflicts--;throw new Conflict();}
  for(const write of writes){const current=this.docs.get(write.path);if(write.previous?current?.updateTime!==write.previous.updateTime:!!current)throw new Conflict();}
  for(const write of writes)this.set(write.path,write.value);this.commits++;
 }
 override async request(url:string,init:RequestInit={}){
  assert.ok(url.endsWith(':runQuery'));const parent=url.slice(this.base.length+1,-':runQuery'.length),q=JSON.parse(String(init.body)).structuredQuery;
  const collection=`${parent}/${q.from[0].collectionId}/`;this.queries.push(collection);let documents=[...this.docs.entries()].filter(([path])=>path.startsWith(collection)&&!path.slice(collection.length).includes('/')).map(([,doc])=>doc);
  const field=(doc:Document,path:string)=>path==='__name__'?doc.name:path.split('.').reduce((v:any,k)=>v?.[k],this.value(doc));
  const compare=(a:Document,b:Document)=>{for(const order of q.orderBy){const av=field(a,order.field.fieldPath),bv=field(b,order.field.fieldPath);if(av===bv)continue;const n=av>bv?1:-1;return order.direction==='DESCENDING'?-n:n;}return 0;};
  if(q.where){const f=q.where.fieldFilter,v=decode(f.value);documents=documents.filter(doc=>{const actual=field(doc,f.field.fieldPath);return f.op==='EQUAL'?actual===v:f.op==='GREATER_THAN'?actual>v:f.op==='GREATER_THAN_OR_EQUAL'?actual>=v:f.op==='IN'?v.includes(actual):false;});}
  documents.sort(compare);
  if(q.startAt){const values=q.startAt.values.map((v:any)=>'referenceValue'in v?v.referenceValue:decode(v));documents=documents.filter(doc=>{for(let i=0;i<q.orderBy.length;i++){const actual=field(doc,q.orderBy[i].field.fieldPath);if(actual===values[i])continue;return q.orderBy[i].direction==='DESCENDING'?actual<values[i]:actual>values[i];}return false;});}
  return Response.json(documents.slice(0,q.limit).map(document=>({document})));
 }
 main(){return this.value(this.docs.get('classes/test/private/state')!) as State&{_storage:any};}
 records(table:string){return [...this.docs.entries()].filter(([path])=>path.startsWith(`classes/test/history_${table}/`)).map(([,doc])=>this.value(doc).record);}
}

function fixture(){const state=seed();for(const table of HISTORY_TABLES)state[table]=[];state.roles=[];state.items=[{id:'activity',name:'Synthetic earning activity',price:125,pointMode:'earn',needDate:false,active:true,version:1},{id:'legacy',name:'Legacy spending item',price:40,needDate:false,active:true,version:1}];return state;}
const owned=(store:MemoryStore,table:string,uid:string)=>[...store.docs.entries()].filter(([path])=>path.startsWith(`classes/test/members/${uid}/history_${table}/`)).map(([,doc])=>store.value(doc).record);

test('archived earning request pays its snapshot once into primary/owner lots and balance metadata only on approval',async()=>{
 const now=Date.now(),store=new MemoryStore(fixture()),repository=new StateRepository(store,'test');
 await repository.execute('student1','shop',{itemId:'activity'},'earn-request',now);
 assert.deepEqual(balance(await repository.readState('student1'),'student1',now),{available:0,reserved:0});
 const pending=store.records('requests')[0];assert.equal(pending.pointMode,'earn');assert.equal(pending.price,125);assert.deepEqual(pending.allocations,[]);assert.equal(store.main().requests.length,0);assert.equal(store.records('lots').length,0);
 assert.deepEqual(owned(store,'requests','student1'),[pending]);
 await repository.execute('teacher','save',{table:'items',id:'activity',version:1,data:{price:750,pointMode:'spend',name:'Changed after request'}},'edit-item',now+1);
 const commits=store.commits;
 await assert.rejects(repository.execute('student2','requestStatus',{id:pending.id,status:'approved',version:1},'forbidden-approval',now+2),/교사/);assert.equal(store.commits,commits);
 const approval={id:pending.id,status:'approved',version:1,reason:'Verified synthetic work'},approvedAt=now+60000;
 await repository.execute('teacher','requestStatus',approval,'approve-earning',approvedAt);
 const lots=store.records('lots'),events=store.records('events'),completed=store.records('requests')[0];
 assert.equal(lots.length,1);assert.equal(lots[0].uid,'student1');assert.equal(lots[0].total,125);assert.equal(lots[0].available,125);assert.equal(lots[0].reserved,0);assert.equal(lots[0].acquiredAt,approvedAt);assert.equal(lots[0].expiresAt,expiry(approvedAt));
 assert.deepEqual(owned(store,'lots','student1'),lots);assert.deepEqual(owned(store,'events','student1'),events);assert.deepEqual(owned(store,'requests','student1'),[completed]);
 assert.equal(completed.status,'approved');assert.equal(completed.version,2);assert.equal(completed.price,125);assert.equal(completed.name,'Synthetic earning activity');assert.equal(completed.pointMode,'earn');
 assert.equal(events.filter(event=>event.type==='grant').length,1);assert.equal(events.find(event=>event.type==='grant')!.amount,125);
 assert.equal(store.main()._storage.counts.lots,1);assert.equal(store.main()._storage.balances.student1[String(expiry(approvedAt))].available,125);assert.equal(store.main()._storage.balances.student1[String(expiry(approvedAt))].reserved,0);
 assert.deepEqual(balance(await repository.readState('student1'),'student1',approvedAt),{available:125,reserved:0});
 const after=store.commits;assert.equal((await repository.execute('teacher','requestStatus',approval,'approve-earning',approvedAt+1)).duplicate,true);assert.equal(store.commits,after);
 await assert.rejects(repository.execute('teacher','requestStatus',approval,'approve-earning-again',approvedAt+2),/처리|변경/);assert.equal(store.records('lots').length,1);
});

test('legacy spending reserves/refunds while cancelled or rejected earning never changes point balances',async()=>{
 const now=Date.now(),store=new MemoryStore(fixture()),repository=new StateRepository(store,'test');
 await repository.execute('teacher','points',{uid:'student1',amount:100,reason:'Synthetic initial funds'},'initial',now);
 await repository.execute('student1','shop',{itemId:'legacy'},'spend-request',now+1);
 const spend=store.records('requests')[0];assert.equal(spend.price,40);assert.equal(spend.pointMode,'spend');assert.deepEqual(balance(await repository.readState('student1'),'student1',now),{available:60,reserved:40});
 await repository.execute('student1','requestStatus',{id:spend.id,status:'cancelled',version:1},'spend-cancel',now+2);assert.deepEqual(balance(await repository.readState('student1'),'student1',now),{available:100,reserved:0});
 for(const [key,status,actor] of [['earn-cancel','cancelled','student2'],['earn-reject','rejected','teacher']] as const){
  await repository.execute('student2','shop',{itemId:'activity'},key,now+3);
  const pending=store.records('requests').find(request=>request.uid==='student2'&&request.status==='pending')!;
  await repository.execute(actor,'requestStatus',{id:pending.id,status,version:1},key+'-process',now+4);
  assert.deepEqual(balance(await repository.readState('student2'),'student2',now),{available:0,reserved:0});
 }
 assert.equal(store.records('lots').filter(lot=>lot.uid==='student2').length,0);assert.ok(store.records('events').filter(event=>event.uid==='student2').every(event=>event.amount===0));
});

test('two simultaneous approvals serialize to one earning grant and reject student-supplied pricing',async()=>{
 const now=Date.now(),store=new MemoryStore(fixture()),repository=new StateRepository(store,'test');
 for(const payload of [{itemId:'activity',pointMode:'spend'},{itemId:'activity',price:100000},{itemId:'activity',uid:'student2'}])await assert.rejects(repository.execute('student1','shop',payload,'forged-'+JSON.stringify(payload).length,now));
 assert.equal(store.commits,0);
 await repository.execute('student1','shop',{itemId:'activity'},'request',now);
 const request=store.records('requests')[0],payload={id:request.id,status:'approved',version:1};
 const results=await Promise.allSettled(['race-one','race-two'].map(key=>repository.execute('teacher','requestStatus',payload,key,now+1)));
 assert.equal(results.filter(result=>result.status==='fulfilled').length,1);assert.equal(results.filter(result=>result.status==='rejected').length,1);assert.equal(store.records('lots').length,1);assert.equal(store.records('lots')[0].total,125);
});

test('an archived earning approval cannot pay a student who became inactive',async()=>{
 const now=Date.now(),store=new MemoryStore(fixture()),repository=new StateRepository(store,'test');
 await repository.execute('student1','shop',{itemId:'activity'},'request',now);const request=store.records('requests')[0];
 await repository.execute('teacher','member',{uid:'student1',active:false,delegations:[]},'inactive',now+1);
 const commits=store.commits;await assert.rejects(repository.execute('teacher','requestStatus',{id:request.id,status:'approved',version:1},'approve-inactive',now+2),/활성|학생|대상/);
 assert.equal(store.commits,commits);assert.equal(store.records('lots').length,0);assert.equal(store.records('requests')[0].status,'pending');
});
