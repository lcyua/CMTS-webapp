import test from 'node:test';
import assert from 'node:assert/strict';
import {command} from '../src/domain';
import {seed} from '../src/seed';
import {formatExamPeriods,validateExamPeriods} from '../src/exam-periods';

const date='2099-01-01';
const application=()=>({typeId:'electrical-technician',date,start:'10:00'});
const attachment=()=>({id:'a'.repeat(64),name:'수험표.jpg',contentType:'image/jpeg',size:1024});

test('recognized periods accept 1 through 7 inclusive and single-period applications',()=>{
 for(let start=1;start<=7;start++)for(let end=start;end<=7;end++){
  const state=seed();command(state,'student1','exam',{...application(),periodStart:start,periodEnd:end},'period-range');
  assert.equal(state.exams[0].periodStart,start);assert.equal(state.exams[0].periodEnd,end);
  assert.equal(formatExamPeriods(state.exams[0]),start===end?`${start}교시`:`${start}~${end}교시`);
 }
 assert.equal(formatExamPeriods({}),'미기록');assert.equal(validateExamPeriods(undefined,undefined),undefined);
});

test('partial, reversed, non-integer or out-of-range periods fail before any mutation',()=>{
 const invalid=[{periodStart:1},{periodEnd:7},{periodStart:7,periodEnd:1},{periodStart:0,periodEnd:7},{periodStart:1,periodEnd:8},{periodStart:1.5,periodEnd:3},{periodStart:'1',periodEnd:3},{periodStart:null,periodEnd:3}];
 for(const range of invalid){
  const state=seed(),before=structuredClone(state);
  assert.throws(()=>command(state,'student1','exam',{...application(),...range},'invalid-periods'),/인정교시/);
  assert.deepEqual(state,before);
 }
});

test('new period and photo metadata survive retries while raw image data is not accepted by the domain',()=>{
 const state=seed(),photo=attachment(),payload={...application(),periodStart:2,periodEnd:4,attachment:photo};
 command(state,'student1','exam',payload,'period-photo',1000);
 assert.deepEqual(state.exams[0].attachment,photo);assert.notEqual(state.exams[0].attachment,photo);
 const before=structuredClone(state);command(state,'student1','exam',payload,'period-photo',2000);assert.deepEqual(state,before);
 const malformed=[{...photo,data:'raw-image'},null,{...photo,name:'../photo.jpg'},{...photo,name:'line\nbreak.jpg'},{...photo,contentType:'image/svg+xml'},{...photo,size:300*1024+1},{...photo,size:0}];
 for(const value of malformed){
  const other=seed(),copy=structuredClone(other);
  assert.throws(()=>command(other,'student1','exam',{...application(),attachment:value},'bad-photo'));
  assert.deepEqual(other,copy);
 }
 const other=seed();assert.throws(()=>command(other,'student1','exam',{...application(),photoUpload:{data:'raw-image'}},'raw-photo'),/허용되지/);
});

test('legacy edits retain period and photo metadata unless replacements are supplied, and archive old metadata',()=>{
 const state=seed(),oldPhoto=attachment();
 command(state,'student1','exam',{...application(),periodStart:1,periodEnd:2,attachment:oldPhoto},'create',1000);
 const id=state.exams[0].id;
 command(state,'student1','exam',{...application(),id,version:1,start:'11:00'},'legacy-edit',2000);
 assert.equal(state.exams[0].periodStart,1);assert.equal(state.exams[0].periodEnd,2);assert.deepEqual(state.exams[0].attachment,oldPhoto);
 const before=structuredClone(state.exams[0]),replacement={...oldPhoto,id:'b'.repeat(64),name:'새 수험표.jpg'};
 command(state,'student1','exam',{...application(),id,version:2,start:'12:00',periodStart:3,periodEnd:5,attachment:replacement},'edit-new-fields',3000);
 assert.equal(state.exams[0].periodStart,3);assert.equal(state.exams[0].periodEnd,5);assert.deepEqual(state.exams[0].attachment,replacement);
 const revision=state.audits.find(audit=>audit.action==='examRevision'&&audit.at===3000);assert.deepEqual(revision?.before,before);
 const snapshot=structuredClone(state);
 assert.throws(()=>command(state,'student1','exam',{...application(),id,version:2,periodStart:1,periodEnd:7},'stale'),/변경/);
 assert.throws(()=>command(state,'student2','exam',{...application(),id,version:3,periodStart:1,periodEnd:7},'wrong-owner'),/수정할 수 없는/);
 assert.throws(()=>command(state,'teacher','exam',{...application(),periodStart:1,periodEnd:7},'teacher-application'),/학생 계정/);
 assert.deepEqual(state,snapshot);
});

test('legacy applications without recognized periods stay unchanged and keep time-conflict validation',()=>{
 const state=seed();command(state,'student1','exam',application(),'legacy',1000);
 assert.equal(Object.hasOwn(state.exams[0],'periodStart'),false);assert.equal(Object.hasOwn(state.exams[0],'periodEnd'),false);
 assert.equal(formatExamPeriods(state.exams[0]),'미기록');
 assert.throws(()=>command(state,'student1','exam',{...application(),periodStart:1,periodEnd:2},'same-time'),/겹치는/);
 command(state,'student1','exam',{...application(),start:'11:00',periodStart:1,periodEnd:2},'different-time');
 assert.equal(state.exams.length,2);
});
