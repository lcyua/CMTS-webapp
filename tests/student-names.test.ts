import test from 'node:test';
import assert from 'node:assert/strict';
import {command,type RecordData,type State} from '../src/domain';
import {seed} from '../src/seed';
import {Store,Conflict,encode,type Document} from '../worker/store';
import {HISTORY_TABLES,StateRepository,type Write} from '../worker/state-repository';

const change=(uid='student1',name='바뀐 이름',version=1,previousStudentNo='01101')=>({uid,name,version,previousStudentNo});
const payload=()=>({changes:[change(),change('student2','두 번째 이름',1,'01102')]});
const profile=(state:State,uid:string)=>state.members.find(member=>member.id===uid)!;

test('bulk student names normalize names and preserve account identities and historical records',()=>{
 const state=seed();state.exams=[{id:'history',uid:'student1',name:'과거 이름',studentNo:'01101',status:'approved'}];
 const before=structuredClone(state),input={changes:[change('student1','  A\u030A 학생  '),change('student2','두 번째 이름',1,'01102')]};
 command(state,'teacher','memberNames',input,'bulk',1234);
 for(const [uid,name] of [['student1','Å 학생'],['student2','두 번째 이름']]){
  const current=profile(state,uid),original=profile(before,uid);
  assert.deepEqual(current,{...original,name,profileVersion:2,profileUpdatedAt:1234});
 }
 for(const table of Object.keys(before).filter(table=>!['members','audits'].includes(table)) as (keyof State)[])assert.deepEqual(state[table],before[table]);
 assert.deepEqual(profile(state,'teacher'),profile(before,'teacher'));
 assert.equal(state.audits.length,before.audits.length+1);assert.equal(state.audits.at(-1)?.action,'memberNames');
 const saved=structuredClone(state);command(state,'teacher','memberNames',input,'bulk',9999);assert.deepEqual(state,saved);
 assert.throws(()=>command(state,'teacher','memberNames',{changes:[change('student1','다른 이름')]},'bulk'),/동일 요청/);assert.deepEqual(state,saved);
});

test('bulk student names require an active teacher and student-only targets',()=>{
 for(const actor of ['student1','student2','missing']){
  const state=seed(),before=structuredClone(state);assert.throws(()=>command(state,actor,'memberNames',payload(),'role'),/교사|활성 학급/);assert.deepEqual(state,before);
 }
 for(const target of ['teacher','missing']){
  const state=seed(),before=structuredClone(state);
  assert.throws(()=>command(state,'teacher','memberNames',{changes:[change(),change(target,'금지',1,'01102')]},'target'),/학생이 없습니다/);assert.deepEqual(state,before);
 }
 const state=seed();profile(state,'teacher').active=false;const before=structuredClone(state);
 assert.throws(()=>command(state,'teacher','memberNames',payload(),'inactive'),/활성 학급/);assert.deepEqual(state,before);
});

test('one invalid or stale row leaves every submitted student and audit record unchanged',()=>{
 const invalid:RecordData[]=[
  change('student2','두 번째 이름',2,'01102'),change('student2','두 번째 이름',1,'09999'),
  change('student2',' ',1,'01102'),change('student2','x'.repeat(101),1,'01102'),
  {...change('student2','정상',1,'01102'),name:123},{...change('student2','정상',1,'01102'),previousStudentNo:1102},
  {...change('student2','정상',1,'01102'),version:0},{...change('student2','정상',1,'01102'),version:1.5},
  {...change('student2','정상',1,'01102'),pin:'2468'},{...change('student2','정상',1,'01102'),role:'teacher'}
 ];
 for(const last of invalid){const state=seed(),before=structuredClone(state);assert.throws(()=>command(state,'teacher','memberNames',{changes:[change(),last]},'atomic'));assert.deepEqual(state,before);}
 for(const version of ['1',NaN,0,2147483647]){
  const state=seed();profile(state,'student2').profileVersion=version;const before=structuredClone(state);
  assert.throws(()=>command(state,'teacher','memberNames',payload(),'bad-version'),/학생정보/);assert.deepEqual(state,before);
 }
});

test('bulk names bound batch size, reject duplicate UIDs and extra payload fields',()=>{
 for(const input of [{changes:[]},{changes:null},{changes:Array(61).fill(change())},{changes:[change(),change()]},{changes:[change()],pin:'2468'}]){
  const state=seed(),before=structuredClone(state);assert.throws(()=>command(state,'teacher','memberNames',input,'invalid'));assert.deepEqual(state,before);
 }
 const state=seed();state.members=state.members.filter(member=>member.role==='teacher');
 const changes=Array.from({length:60},(_,index)=>change(`bulk${index}`,`새 이름 ${index}`,1,String(index+1).padStart(5,'0')));
 state.members.push(...changes.map(row=>({id:row.uid,name:'이전 이름',studentNo:row.previousStudentNo,role:'student',active:true})));
 command(state,'teacher','memberNames',{changes},'limit');
 assert.equal(state.members.filter(member=>member.role==='student'&&member.profileVersion===2).length,60);
});

test('unchanged names do not increment versions while other students in the batch change',()=>{
 const state=seed(),unchanged=structuredClone(profile(state,'student1'));
 command(state,'teacher','memberNames',{changes:[change('student1',unchanged.name),change('student2','수정',1,'01102')]},'mixed');
 assert.deepEqual(profile(state,'student1'),unchanged);assert.equal(profile(state,'student2').profileVersion,2);
 const before=structuredClone(state);
 command(state,'teacher','memberNames',{changes:[change('student1','  '+unchanged.name+'  '),change('student2','수정',2,'01102')]},'no-change');
 assert.deepEqual(state,before);
});

test('inactive students can be renamed but deleted students must be restored before any batch change',()=>{
 const inactive=seed();profile(inactive,'student2').active=false;
 command(inactive,'teacher','memberNames',payload(),'inactive-name');assert.equal(profile(inactive,'student2').name,'두 번째 이름');assert.equal(profile(inactive,'student2').active,false);
 const deleted=seed();profile(deleted,'student2').deletedAt=0;profile(deleted,'student2').active=false;const before=structuredClone(deleted);
 assert.throws(()=>command(deleted,'teacher','memberNames',payload(),'deleted-name'),/복원/);assert.deepEqual(deleted,before);
});

class NamesStore extends Store {
 docs=new Map<string,Document>();reads:string[]=[];writes:Write[][]=[];version=0;conflict=false;
 constructor(){super('demo-bulk-names',async()=>{throw Error('No live service access');});const state=seed();for(const table of HISTORY_TABLES)state[table]=[];this.set('classes/test/private/state',state);this.set('classes/test/pinAccounts/untouched',{uid:'student1',salt:'synthetic-salt',hash:'synthetic-hash',active:true});}
 set(path:string,value:unknown){this.docs.set(path,{name:this.base.slice(this.base.indexOf('projects/'))+'/'+path,fields:encode(value).mapValue.fields,updateTime:String(++this.version)});}
 valueAt(path:string){return this.value(this.docs.get(path)||null);}
 override async get(path:string){this.reads.push(path);return structuredClone(this.docs.get(path)||null);}
 override async getMany(paths:string[]){return Promise.all(paths.map(path=>this.get(path)));}
 override async request(_url:string,_init:RequestInit={}):Promise<Response>{throw Error('Bulk names must not query credential or history services');}
 override async put(writes:Write[]){
  if(this.conflict){this.conflict=false;const state=this.valueAt('classes/test/private/state');profile(state,'student2').profileVersion=2;this.set('classes/test/private/state',state);throw new Conflict();}
  for(const write of writes){const current=this.docs.get(write.path);if(write.previous?current?.updateTime!==write.previous.updateTime:!!current)throw new Conflict();}
  for(const write of writes)this.set(write.path,write.value);this.writes.push(structuredClone(writes));
 }
}

test('repository saves a whole name batch once with zero credential reads, durable retries and stale-CAS rejection',async()=>{
 const store=new NamesStore(),repository=new StateRepository(store,'test'),credential=store.valueAt('classes/test/pinAccounts/untouched');
 await repository.execute('teacher','memberNames',payload(),'batch',1000);
 assert.equal(store.writes.length,1);assert.equal(store.valueAt('classes/test/private/state').members.filter((member:RecordData)=>member.profileVersion===2).length,2);
 assert.equal(store.reads.some(path=>path.includes('/pinAccounts/')),false);assert.deepEqual(store.valueAt('classes/test/pinAccounts/untouched'),credential);
 assert.equal((await repository.execute('teacher','memberNames',payload(),'batch',2000)).duplicate,true);assert.equal(store.writes.length,1);
 const refused=new NamesStore();await assert.rejects(new StateRepository(refused,'test').execute('student1','memberNames',payload(),'student'),/교사/);assert.deepEqual(refused.reads,['classes/test/private/state']);assert.equal(refused.writes.length,0);
 const stale=new NamesStore();stale.conflict=true;
 await assert.rejects(new StateRepository(stale,'test').execute('teacher','memberNames',payload(),'conflict'),/학생정보/);
 assert.equal(stale.writes.length,0);assert.equal(profile(stale.valueAt('classes/test/private/state'),'student1').name,'김하늘');assert.equal(stale.reads.some(path=>path.includes('/pinAccounts/')),false);
});
