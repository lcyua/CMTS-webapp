import test from 'node:test';import assert from 'node:assert/strict';
import {seed} from '../src/seed';import {kstDate,type State,type RecordData} from '../src/domain';
import {Store,Conflict,encode,decode,type Document} from '../worker/store';
import {HISTORY_TABLES,StateRepository,partitionState,type Write} from '../worker/state-repository';

/** Every identity, answer and database operation in this file is synthetic. */
class MemoryStore extends Store {
 docs=new Map<string,Document>();queries:any[]=[];version=0;commits=0;writeCounts:number[]=[];beforePut:(()=>void)|null=null;
 constructor(state:State){super('demo-quiz-batch',async()=>'synthetic-only');this.set('classes/test/private/state',state);}
 set(path:string,value:unknown){this.docs.set(path,{name:`projects/${this.project}/databases/(default)/documents/${path}`,fields:encode(value).mapValue.fields,updateTime:String(++this.version)});}
 override async get(path:string){return structuredClone(this.docs.get(path)||null);}
 override async getMany(paths:string[]){return Promise.all(paths.map(path=>this.get(path)));}
 override async put(writes:Write[]){
  this.beforePut?.();
  for(const write of writes){const current=this.docs.get(write.path);if(write.previous?current?.updateTime!==write.previous.updateTime:!!current)throw new Conflict();}
  for(const write of writes)this.set(write.path,write.value);this.commits++;this.writeCounts.push(writes.length);
 }
 override async request(url:string,init:RequestInit={}){
  assert.ok(url.endsWith(':runQuery'));const parent=url.slice(this.base.length+1,-':runQuery'.length),q=JSON.parse(String(init.body)).structuredQuery;this.queries.push(q);
  const collection=`${parent}/${q.from[0].collectionId}/`;let docs=[...this.docs.entries()].filter(([path])=>path.startsWith(collection)&&!path.slice(collection.length).includes('/')).map(([,doc])=>doc);
  const field=(doc:Document,path:string):any=>path==='__name__'?doc.name:path.split('.').reduce((value:any,key)=>value?.[key],this.value(doc));
  if(q.where){const f=q.where.fieldFilter,value=decode(f.value);docs=docs.filter(doc=>{const actual=field(doc,f.field.fieldPath);return f.op==='EQUAL'?actual===value:f.op==='GREATER_THAN'?actual>value:f.op==='GREATER_THAN_OR_EQUAL'?actual>=value:f.op==='IN'?value.includes(actual):false;});}
  docs.sort((a,b)=>{for(const order of q.orderBy){const av=field(a,order.field.fieldPath),bv=field(b,order.field.fieldPath);if(av===bv)continue;const sign=av>bv?1:-1;return order.direction==='DESCENDING'?-sign:sign;}return 0;});
  if(q.startAt){const values=q.startAt.values.map((value:any)=>'referenceValue'in value?value.referenceValue:decode(value));docs=docs.filter(doc=>{for(let i=0;i<q.orderBy.length;i++){const actual=field(doc,q.orderBy[i].field.fieldPath);if(actual===values[i])continue;return q.orderBy[i].direction==='DESCENDING'?actual<values[i]:actual>values[i];}return false;});}
  return Response.json(docs.slice(0,q.limit).map(document=>({document})));
 }
 main(){return this.value(this.docs.get('classes/test/private/state')!) as State&{_storage:any};}
 records(table:string){return [...this.docs.entries()].filter(([path])=>path.startsWith(`classes/test/history_${table}/`)).map(([,doc])=>this.value(doc).record);}
 snapshot(){return structuredClone([...this.docs]);}
}
const now=Date.now(),today=kstDate(now);
const date=(offset:number)=>new Date(Date.parse(today+'T00:00:00Z')+offset*86400000).toISOString().slice(0,10);
function fixture(){const s=seed();for(const table of HISTORY_TABLES)s[table]=[];return s;}
function rows(count=200,base=0){return Array.from({length:count},(_,i)=>({id:(base+i+1).toString(16).padStart(64,'0'),date:date(i),question:`Synthetic question ${i+1}`,options:['Synthetic one','Synthetic two','Synthetic three','Synthetic four'],answer:2,explanation:'Synthetic explanation'}));}
function archived(state:State){const split=partitionState(state,'test'),store=new MemoryStore(split.main);for(const row of split.records)store.set(row.path,row.value);return store;}

test('200 scheduled questions commit once within limits with bounded IN hydration and private paged reads',async()=>{
 const store=new MemoryStore(fixture()),repository=new StateRepository(store,'test'),p={rows:rows()};
 await repository.execute('teacher','quizBatch',p,'synthetic-bulk-200',now);
 assert.equal(store.commits,1);assert.ok(store.writeCounts[0]<=500);assert.equal(store.records('quizzes').length,200);assert.equal(new Set(store.records('quizzes').map(row=>row.id)).size,200);
 assert.equal(store.main().quizzes.length,0);assert.equal(store.main()._storage.counts.quizzes,200);assert.equal(store.records('audits').filter(row=>row.action==='quizBatch').length,1);
 assert.equal(store.queries.length,14);assert.ok(store.queries.every(q=>q.where.fieldFilter.op==='IN'&&decode(q.where.fieldFilter.value).length<=30));
 const beforeQueries=store.queries.length;assert.equal((await repository.execute('teacher','quizBatch',p,'synthetic-bulk-200',now+1)).duplicate,true);assert.equal(store.commits,1);assert.equal(store.queries.length,beforeQueries);
 const teacher=await repository.readState('teacher');assert.equal((teacher as any).history.counts.quizzes,200);assert.equal(teacher.quizzes.length,20);
 const student=await repository.readState('student1');assert.equal(student.quizzes.length,1);assert.equal(student.quizzes[0].date,today);assert.equal(student.quizzes[0].answer,undefined);assert.equal(student.quizzes[0].explanation,undefined);assert.deepEqual(student.audits,[]);
 await assert.rejects(repository.listHistory('student1','quizzes'),/권한/);
 const found:RecordData[]=[];let cursor:string|null=null;do{const page=await repository.listHistory('teacher','quizzes',cursor,50);found.push(...page.records);cursor=page.nextCursor;}while(cursor);
 assert.equal(found.length,200);assert.equal(new Set(found.map(row=>row.id)).size,200);assert.ok(found.every(row=>row.active===true&&row.answer===2));
});

test('an archived conflicting last date or submitted attempt rejects the entire batch without a prefix write',async()=>{
 for(const conflict of ['active','attempt']){
  const state=fixture(),batch=rows();
  if(conflict==='active')state.quizzes=[{...batch.at(-1),id:'synthetic-existing-active',active:true,version:1,createdAt:now-1}];
  else state.attempts=[{id:'synthetic-attempt',uid:'student1',date:today,quizId:'old-quiz',at:now-1}];
  const store=archived(state),repository=new StateRepository(store,'test'),before=store.snapshot();
  await assert.rejects(repository.execute('teacher','quizBatch',{rows:batch},'synthetic-conflict-'+conflict,now),/날짜|문제|제출|중복/);
  assert.equal(store.commits,0);assert.deepEqual(store.snapshot(),before);
 }
});

test('inactive drafts are preserved while student callers and malformed batches are rejected before storage queries',async()=>{
 const state=fixture();state.quizzes=[{...rows(1)[0],id:'synthetic-draft',active:false,version:1,createdAt:now-1}];
 const store=archived(state),repository=new StateRepository(store,'test');
 await assert.rejects(repository.execute('student1','quizBatch',{rows:rows(1)},'synthetic-student-bulk',now),/교사/);assert.equal(store.queries.length,0);assert.equal(store.commits,0);
 await assert.rejects(repository.execute('teacher','quizBatch',{rows:rows(201)},'synthetic-too-many',now),/200/);assert.equal(store.queries.length,0);
 const duplicate=rows(2);duplicate[1].date=duplicate[0].date;await assert.rejects(repository.execute('teacher','quizBatch',{rows:duplicate},'synthetic-duplicate-date',now),/중복|날짜/);assert.equal(store.commits,0);
 await repository.execute('teacher','quizBatch',{rows:rows(1)},'synthetic-with-draft',now);const all=store.records('quizzes');assert.equal(all.length,2);assert.equal(all.find(row=>row.id==='synthetic-draft')?.active,false);assert.equal(all.filter(row=>row.active).length,1);
});

test('a concurrent question inserted before CAS is re-read and blocks every new batch row',async()=>{
 const store=new MemoryStore(fixture()),repository=new StateRepository(store,'test'),batch=rows();
 store.beforePut=()=>{store.beforePut=null;const source=store.main();source.quizzes.push({...batch[199],id:'concurrent-existing',active:true,version:1,createdAt:now});store.set('classes/test/private/state',source);};
 await assert.rejects(repository.execute('teacher','quizBatch',{rows:batch},'synthetic-racing-date',now),/날짜|문제|중복/);
 assert.equal(store.commits,0);assert.equal(store.records('quizzes').length,0);assert.equal(store.main().quizzes[0].id,'concurrent-existing');
});

test('concurrent identical approval stores one batch and distinct approvals cannot duplicate scheduled dates',async()=>{
 for(const sameKey of [true,false]){
  const store=new MemoryStore(fixture()),repository=new StateRepository(store,'test'),batch=rows(30);
  const result=await Promise.allSettled(['one',sameKey?'one':'two'].map((key,index)=>repository.execute('teacher','quizBatch',{rows:sameKey?batch:rows(30,index*1000)},'synthetic-race-'+key,now)));
  assert.equal(store.commits,1);assert.equal(store.records('quizzes').length,30);
  if(sameKey){assert.equal(result.filter(item=>item.status==='fulfilled').length,2);assert.equal(result.filter(item=>item.status==='fulfilled'&&!item.value.duplicate).length,1);}
  else assert.equal(result.filter(item=>item.status==='rejected').length,1);
 }
});

test('an exact committed retry crosses KST midnight without writing again, while a fresh past-date import is rejected',async()=>{
 const fixedNow=Date.parse('2027-01-31T14:59:00Z'),afterMidnight=fixedNow+2*60000;
 assert.equal(kstDate(fixedNow),'2027-01-31');assert.equal(kstDate(afterMidnight),'2027-02-01');
 const store=new MemoryStore(fixture()),repository=new StateRepository(store,'test');
 const payload={rows:rows(1).map(row=>({...row,date:kstDate(fixedNow)}))};
 await repository.execute('teacher','quizBatch',payload,'synthetic-midnight-retry',fixedNow);
 const committed=store.snapshot(),queries=store.queries.length;
 const retry=await repository.execute('teacher','quizBatch',payload,'synthetic-midnight-retry',afterMidnight);
 assert.equal(retry.duplicate,true);assert.equal(store.commits,1);assert.equal(store.queries.length,queries);assert.deepEqual(store.snapshot(),committed);
 await assert.rejects(repository.execute('teacher','quizBatch',payload,'synthetic-midnight-new-key',afterMidnight),/날짜|오늘/);
 assert.equal(store.commits,1);assert.deepEqual(store.snapshot(),committed);
});
