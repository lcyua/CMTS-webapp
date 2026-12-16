import test from 'node:test';import assert from 'node:assert/strict';
import {normalizeQuizBatchInput,validateQuizBatchInput,validateQuizBatchCommand,applyQuizBatch,quizBatchSchedule,QUIZ_BATCH_MAX_BYTES,QUIZ_BATCH_MAX_ROWS} from '../src/quiz-batch';
import {seed} from '../src/seed';
const today='2027-03-01',now=Date.parse(today+'T00:00:00+09:00');
const row=(date=today)=>({date,question:'문제',options:['보기1','보기2','보기3','보기4'] as [string,string,string,string],answer:2,explanation:'해설'});
const day=(index:number)=>new Date(Date.parse(today+'T00:00:00Z')+index*86400000).toISOString().slice(0,10);
const command=(count=1)=>({rows:Array.from({length:count},(_,index)=>({...row(day(index)),id:index.toString(16).padStart(64,'0')}))});
function empty(){const s=seed();s.quizzes=[];s.attempts=[];return s;}

test('bulk quiz validation accepts exactly200 canonical rows without client IDs or publish metadata',()=>{
 const source={rows:Array.from({length:QUIZ_BATCH_MAX_ROWS},(_,index)=>({...row(day(index)),question:'  문제  ',explanation:' 설명 '}))};
 const result=normalizeQuizBatchInput(source,today);assert.equal(result.rows.length,200);assert.equal(result.rows[0].question,'문제');assert.equal(result.rows[0].explanation,'설명');assert.equal(source.rows[0].question,'  문제  ');
 result.rows[0].options[0]='수정';assert.equal(source.rows[0].options[0],'보기1');validateQuizBatchInput(source,today);
 for(const extra of [{id:'a'.repeat(64)},{active:true},{uid:'student'},{version:1}])assert.throws(()=>normalizeQuizBatchInput({rows:[{...row(),...extra}]},today),/항목/);
 for(const raw of [null,[],{rows:[]},{rows:Array.from({length:201},(_,index)=>row(day(index)))},{rows:[row()],active:true}])assert.throws(()=>normalizeQuizBatchInput(raw,today),/1~200/);
});

test('bulk quiz validation rejects a later invalid row without changing any earlier data or exposing its text',()=>{
 const cases=[{date:'2027-02-28'},{date:'2027-02-30'},{question:''},{question:'x'.repeat(2001)},{options:['1','2','3']},{options:['1','','3','4']},{options:['1','2','3','x'.repeat(1001)]},{answer:0},{answer:5},{answer:'2'},{explanation:'x'.repeat(4001)},{question:'private\u0000question'}];
 for(const invalid of cases){const raw={rows:[row(),{...row(day(1)),...invalid}]},before=structuredClone(raw);assert.throws(()=>normalizeQuizBatchInput(raw,today));assert.deepEqual(raw,before);}
 assert.throws(()=>normalizeQuizBatchInput({rows:[row(),row()]},today),/중복/);
 for(const date of ['bad','2019-12-31','2101-01-01'])assert.throws(()=>normalizeQuizBatchInput({rows:[row()]},date),/기준 날짜/);
 const inherited=Object.create({rows:[row()]});assert.throws(()=>normalizeQuizBatchInput(inherited,today));
});

test('bulk normalized content is byte bounded and internal generated IDs do not consume its public allowance',()=>{
 const large={rows:Array.from({length:200},(_,index)=>({...row(day(index)),question:'가'.repeat(1000)}))};
 assert.ok(new TextEncoder().encode(JSON.stringify(large)).length>QUIZ_BATCH_MAX_BYTES);assert.throws(()=>normalizeQuizBatchInput(large,today),/512KB/);
 const near={rows:Array.from({length:200},(_,index)=>({...row(day(index)),question:'x'.repeat(2000),explanation:'e'.repeat(400)}))};
 const publicInput=normalizeQuizBatchInput(near,today),internal={rows:publicInput.rows.map((entry,index)=>({...entry,id:index.toString(16).padStart(64,'0')}))};
 validateQuizBatchCommand(internal,today);
});

test('internal bulk commands require unique server-generated IDs and reject all unexpected fields',()=>{
 validateQuizBatchCommand(command(200),today);
 for(const id of ['uid','a'.repeat(63),'G'.repeat(64)])assert.throws(()=>validateQuizBatchCommand({rows:[{...row(),id}]},today),/ID/);
 assert.throws(()=>validateQuizBatchCommand({rows:[{...row(),id:'a'.repeat(64)},{...row(day(1)),id:'a'.repeat(64)}]},today),/중복/);
 assert.throws(()=>validateQuizBatchCommand({rows:[{...row(),id:'a'.repeat(64),active:false}]},today),/항목/);
});

test('apply validates all200 rows before returning new active records and leaves existing drafts and state untouched',()=>{
 const s=empty();s.quizzes=[{...row(),id:'existing-draft',active:false,version:3,createdAt:1}];const before=structuredClone(s),payload=command(200),original=structuredClone(payload);
 const records=applyQuizBatch(s,payload,now);assert.equal(records.length,200);assert.deepEqual(s,before);assert.deepEqual(payload,original);assert.ok(records.every(entry=>entry.active===true&&entry.version===1&&entry.createdAt===now));
 records[0].options[0]='수정';assert.equal(payload.rows[0].options[0],'보기1');assert.equal(s.quizzes[0].options[0],'보기1');
});

test('batch import blocks any date with an active quiz or submitted attempt and never overwrites an existing record',()=>{
 for(const setup of [
  (s:ReturnType<typeof empty>)=>s.quizzes.push({...row(day(199)),id:'active',active:true}),
  (s:ReturnType<typeof empty>)=>s.quizzes.push({...row(day(199)),id:'submitted-inactive',active:false,submittedAt:1}),
  (s:ReturnType<typeof empty>)=>s.attempts.push({id:'attempt',uid:'student1',date:day(199)}),
  (s:ReturnType<typeof empty>)=>{s.quizzes.push({...row(day(199)),id:'target',active:false});s.attempts.push({id:'attempt',uid:'student1',quizId:'target'});}
 ]){const s=empty();setup(s);const before=structuredClone(s);assert.throws(()=>applyQuizBatch(s,command(200),now),/이미 출제됐거나 제출 기록/);assert.deepEqual(s,before);}
 const s=empty();s.quizzes.push({...row(day(1)),id:'0'.repeat(64),active:false});const before=structuredClone(s);assert.throws(()=>applyQuizBatch(s,command(),now),/이미 존재하는 문제 ID/);assert.deepEqual(s,before);
});

test('batch conflict errors list only bounded dates and never question/answer content',()=>{
 const s=empty(),payload=command(30);s.quizzes=payload.rows.map(entry=>({...entry,id:'existing-'+entry.id,question:'PRIVATE QUESTION',active:true}));
 assert.throws(()=>applyQuizBatch(s,payload,now),error=>error instanceof Error&&error.message.includes('외 10일')&&!error.message.includes('PRIVATE')&&error.message.length<400);
 for(const stamp of [NaN,-1,1.1])assert.throws(()=>applyQuizBatch(empty(),command(),stamp),/승인 시간/);
});

test('blank-date scheduling preserves explicit dates and deterministically fills consecutive unreserved days',()=>{
 const bank=[{...row(''),row:2},{...row(day(1)),row:3},{...row(''),row:4},{...row(day(4)),row:5},{...row(''),row:6}];
 const before=structuredClone(bank),scheduled=quizBatchSchedule(bank,today,today);assert.deepEqual(scheduled.rows.map(entry=>entry.date),[day(0),day(1),day(2),day(4),day(3)]);assert.deepEqual(bank,before);assert.equal(Object.hasOwn(scheduled.rows[0],'row'),false);
 const twoHundred=quizBatchSchedule(Array.from({length:200},()=>row('')),today,today);assert.equal(twoHundred.rows[199].date,day(199));assert.equal(new Set(twoHundred.rows.map(entry=>entry.date)).size,200);
 const leap=quizBatchSchedule([row(''),row(''),row('')],'2028-02-28','2028-02-28');assert.deepEqual(leap.rows.map(entry=>entry.date),['2028-02-28','2028-02-29','2028-03-01']);
});

test('scheduling rejects past or duplicate explicit dates, an invalid start and date overflow without partial results',()=>{
 for(const rows of [[row('2027-02-28')],[row(),row()],[row('bad')],[]])assert.throws(()=>quizBatchSchedule(rows,today,today));
 for(const start of ['2027-02-28','2027-02-30','bad'])assert.throws(()=>quizBatchSchedule([row('')],start,today),/시작일/);
 assert.throws(()=>quizBatchSchedule([row(''),row('')],'2100-12-31','2100-12-31'),/지원 범위/);
 const last=quizBatchSchedule([row('')],'2100-12-31','2100-12-31');assert.equal(last.rows[0].date,'2100-12-31');
 const noMoreBlanks=quizBatchSchedule([row(''),row('2027-03-01')],'2100-12-31',today);assert.deepEqual(noMoreBlanks.rows.map(entry=>entry.date),['2100-12-31','2027-03-01']);
});


test('fully dated files do not depend on a hidden stale start date after midnight',()=>{
 const row={date:'2027-02-02',question:'합성 문제',options:['a','b','c','d'],answer:1,explanation:''};
 assert.equal(quizBatchSchedule([row],'2027-02-01','2027-02-02').rows[0].date,'2027-02-02');
 assert.throws(()=>quizBatchSchedule([{...row,date:''}],'2027-02-01','2027-02-02'),/시작일/);
});
