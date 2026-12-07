import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../src/seed';
import type {State} from '../src/domain';
import {MAX_EXAM_PHOTO_BYTES,validateExamAttachment,validateExamPhoto} from '../src/exam-photo';
import {Store,Conflict,encode,decode,type Document} from '../worker/store';
import {HISTORY_TABLES,StateRepository,partitionState,type Write} from '../worker/state-repository';
import {readExamPhoto,submitExam} from '../worker/exam-attachments';
import {syntheticJpeg,syntheticPhoto} from './helpers/exam-photo-fixture';

class MemoryStore extends Store{
 docs=new Map<string,Document>();version=0;commits=0;conflicts=0;reads:string[]=[];
 constructor(state:State){super('demo-exam-photo',async()=>'synthetic');this.set('classes/test/private/state',state);}
 set(path:string,value:unknown){this.docs.set(path,{name:`projects/demo-exam-photo/databases/(default)/documents/${path}`,fields:encode(value).mapValue.fields,updateTime:String(++this.version)});}
 override async get(path:string){this.reads.push(path);return structuredClone(this.docs.get(path)||null);}
 override async getMany(paths:string[]){return Promise.all(paths.map(path=>this.get(path)));}
 override async put(writes:Write[]){
  if(this.conflicts>0){this.conflicts--;throw new Conflict();}
  for(const write of writes){const current=this.docs.get(write.path);if(write.previous?current?.updateTime!==write.previous.updateTime:!!current)throw new Conflict();}
  for(const write of writes)this.set(write.path,write.value);this.commits++;
 }
 override async request(url:string,init:RequestInit={}){
  assert.ok(url.endsWith(':runQuery'));const parent=url.slice(this.base.length+1,-':runQuery'.length),q=JSON.parse(String(init.body)).structuredQuery;
  const collection=`${parent}/${q.from[0].collectionId}/`;let documents=[...this.docs.entries()].filter(([path])=>path.startsWith(collection)&&!path.slice(collection.length).includes('/')).map(([,doc])=>doc);
  const field=(doc:Document,path:string)=>path==='__name__'?doc.name:path.split('.').reduce((value:any,key)=>value?.[key],this.value(doc));
  if(q.where){const f=q.where.fieldFilter,value=decode(f.value);documents=documents.filter(doc=>{const actual=field(doc,f.field.fieldPath);return f.op==='EQUAL'?actual===value:f.op==='GREATER_THAN'?actual>value:f.op==='GREATER_THAN_OR_EQUAL'?actual>=value:f.op==='IN'?value.includes(actual):false;});}
  documents.sort((a,b)=>{for(const order of q.orderBy){const av=field(a,order.field.fieldPath),bv=field(b,order.field.fieldPath);if(av===bv)continue;const sign=av>bv?1:-1;return order.direction==='DESCENDING'?-sign:sign;}return 0;});
  return Response.json(documents.slice(0,q.limit).map(document=>({document})));
 }
 records(table:string){return [...this.docs.entries()].filter(([path])=>path.startsWith(`classes/test/history_${table}/`)).map(([,document])=>this.value(document).record);}
 photoDocuments(){return [...this.docs.entries()].filter(([path])=>path.startsWith('classes/test/examAttachments/')).map(([path,doc])=>({path,...this.value(doc)}));}
}
const payload=(start='10:00')=>({typeId:'fixture-exam',date:'2099-01-01',start,periodStart:1,periodEnd:2});
function setup(generation?:string){
 const state=seed();for(const table of HISTORY_TABLES)state[table]=[];state.examTypes=[{id:'fixture-exam',name:'합성 시험',active:true,version:1}];
 const prepared=partitionState(state,'test',0,generation),store=new MemoryStore(prepared.main);for(const row of prepared.records)store.set(row.path,row.value);
 return {store,repository:new StateRepository(store,'test')};
}

test('photo validation rejects forged types, paths, oversized bodies, noncanonical data and non-JPEG content',()=>{
 assert.doesNotThrow(()=>validateExamPhoto(syntheticPhoto()));
 for(const changed of [{contentType:'image/svg+xml'},{name:'../수험표.jpg'},{name:'수험표.png'},{size:MAX_EXAM_PHOTO_BYTES+1},{size:630},{data:syntheticJpeg+'\n'},{data:btoa('<svg></svg>'),size:11},{data:btoa('\xff\xd8\xff\xd9'),size:4},{extra:true}])assert.throws(()=>validateExamPhoto({...syntheticPhoto(),...changed}));
 const meta={id:'a'.repeat(64),name:'수험표.jpg',contentType:'image/jpeg',size:631};
 assert.doesNotThrow(()=>validateExamAttachment(meta));assert.throws(()=>validateExamAttachment({...meta,data:syntheticJpeg}));
 const data=Uint8Array.from(atob(syntheticJpeg),c=>c.charCodeAt(0)),frame=data.findIndex((byte,index)=>byte===0xff&&data[index+1]===0xc0);data[frame+7]=0x20;data[frame+8]=0;
 assert.throws(()=>validateExamPhoto({...syntheticPhoto(),data:btoa(String.fromCharCode(...data))}),/크기/);
});

test('photo and exam commit atomically, while every state/history/audit/receipt excludes bytes',async()=>{
 const {store,repository}=setup();store.conflicts=1;
 await submitExam(repository,'student1',{...payload(),photoUpload:syntheticPhoto()},'new',1000);
 assert.equal(store.commits,1);const exam=store.records('exams')[0],photos=store.photoDocuments();assert.equal(photos.length,1);assert.equal(photos[0].examId,exam.id);assert.equal(photos[0].uid,'student1');
 assert.deepEqual(exam.attachment,{id:photos[0].path.split('/').at(-1),name:'수험표.jpg',contentType:'image/jpeg',size:631});
 for(const [path,doc] of store.docs)if(!path.includes('/examAttachments/'))assert.equal(JSON.stringify(store.value(doc)).includes(syntheticJpeg),false,path);
 assert.deepEqual(await readExamPhoto(repository,'student1',exam.id),syntheticPhoto());assert.deepEqual(await readExamPhoto(repository,'teacher',exam.id),syntheticPhoto());
 const before=store.commits;await submitExam(repository,'student1',{...payload(),photoUpload:syntheticPhoto()},'new',2000);assert.equal(store.commits,before);
 await assert.rejects(submitExam(repository,'student1',{...payload(),photoUpload:syntheticPhoto('다른이름.jpg')},'new',2000),/동일 요청/);assert.equal(store.commits,before);
});

test('invalid application and untrusted attachment references cannot leave an orphan photo',async()=>{
 const {store,repository}=setup();
 await assert.rejects(submitExam(repository,'student1',{...payload(),date:'invalid',photoUpload:syntheticPhoto()},'invalid'));
 await assert.rejects(submitExam(repository,'teacher',{...payload(),photoUpload:syntheticPhoto()},'teacher'));
 await assert.rejects(submitExam(repository,'student1',{...payload(),attachment:{id:'a'.repeat(64)}},'forged'),/파일 선택/);
 assert.equal(store.commits,0);assert.equal(store.photoDocuments().length,0);
});

test('replacement erases the previous bytes in the same commit and keeps metadata history only',async()=>{
 const {store,repository}=setup();await submitExam(repository,'student1',{...payload(),photoUpload:syntheticPhoto()},'new',1000);
 const first=store.records('exams')[0],oldId=first.attachment.id;
 await submitExam(repository,'student1',{...payload('11:00'),id:first.id,version:1,photoUpload:syntheticPhoto('다시선택.jpg')},'edit',2000);
 const next=store.records('exams')[0],old=store.photoDocuments().find(photo=>photo.path.endsWith(oldId));assert.notEqual(next.attachment.id,oldId);assert.equal(old.deleted,true);assert.equal(old.photo,undefined);
 assert.deepEqual(store.records('audits').find(audit=>audit.action==='examRevision').before.attachment,first.attachment);
 assert.equal((await readExamPhoto(repository,'teacher',next.id,next.attachment.id)).name,'다시선택.jpg');
 await assert.rejects(readExamPhoto(repository,'teacher',next.id,oldId),/권한/);
 const before=store.commits;await assert.rejects(submitExam(repository,'student1',{...payload('12:00'),id:first.id,version:1,photoUpload:syntheticPhoto('오래된창.jpg')},'stale',3000),/변경/);assert.equal(store.commits,before);assert.equal(store.photoDocuments().length,2);
 await submitExam(repository,'student1',{...payload('12:00'),id:first.id,version:2},'no-replacement',4000);assert.equal(store.records('exams')[0].attachment.id,next.attachment.id);
});

test('only the applicant and active class teachers can read bytes, including partition generations',async()=>{
 const {store,repository}=setup('restored');await submitExam(repository,'student1',{...payload(),photoUpload:syntheticPhoto()},'new',1000);
 const exam=(await repository.listHistory('student1','exams')).records[0];assert.deepEqual(await readExamPhoto(repository,'student1',exam.id),syntheticPhoto());
 store.reads=[];await assert.rejects(readExamPhoto(repository,'student2',exam.id),/권한/);assert.equal(store.reads.some(path=>path.includes('/examAttachments/')),false);
 await assert.rejects(readExamPhoto(repository,'missing',exam.id),/권한/);await assert.rejects(readExamPhoto(repository,'teacher','../escape'),/권한/);
 const state=store.value(await store.get(repository.statePath));state.members.find((m:any)=>m.id==='student1').active=false;store.set(repository.statePath,state);
 await assert.rejects(readExamPhoto(repository,'student1',exam.id),/권한/);assert.deepEqual(await readExamPhoto(repository,'teacher',exam.id),syntheticPhoto());
 const photo=store.photoDocuments()[0];store.set(photo.path,{...photo,uid:'student2'});await assert.rejects(readExamPhoto(repository,'teacher',exam.id),/권한/);
});

test('photo plan composes with existing atomic effects and failed plans write nothing',async()=>{
 const {store,repository}=setup(),marker='classes/test/private/synthetic-hook';
 await submitExam(repository,'student1',{...payload(),photoUpload:syntheticPhoto()},'with-hook',1000,{extraPaths:[marker],plan:context=>({writes:[{path:marker,value:{examCount:context.after.exams.length},previous:context.docs.get(marker)??null}]})});
 assert.deepEqual(store.value(await store.get(marker)),{examCount:1});
 const commits=store.commits;await assert.rejects(submitExam(repository,'student1',{...payload('12:00'),photoUpload:syntheticPhoto()},'failed-hook',2000,{plan:()=>{throw Error('synthetic hook rejected');}}),/synthetic/);assert.equal(store.commits,commits);assert.equal(store.photoDocuments().length,1);
});
