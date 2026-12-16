import test from 'node:test';
import assert from 'node:assert/strict';
import {balance,command,expiry,type State,type RecordData} from '../src/domain';
import {seed} from '../src/seed';
import {settingData} from '../src/validation';
import {pointMode,shopPointDelta,formatShopPoints} from '../src/shop-points';

const submittedAt=Date.parse('2027-01-10T01:00:00Z'),approvedAt=Date.parse('2027-02-28T13:00:00Z');
function fixture(mode:'spend'|'earn'='earn',price=100):State{
 const s=seed();s.lots=[];s.events=[];s.requests=[];s.inbox=[];s.audits=[];
 s.items=[{id:'activity',name:'합성 활동',pointMode:mode,price,needDate:false,active:true,version:1}];return s;
}
function submit(s:State,key='request'){
 command(s,'student1','shop',{itemId:'activity'},key,submittedAt);return s.requests.at(-1)!;
}
function process(s:State,r:RecordData,status:string,actor='teacher',key='process',now=approvedAt){
 command(s,actor,'requestStatus',{id:r.id,status,version:r.version,reason:'합성 확인'},key,now);
}
function rejectsUnchanged(s:State,operation:()=>void,pattern?:RegExp){const before=structuredClone(s);if(pattern)assert.throws(operation,pattern);else assert.throws(operation);assert.deepEqual(s,before);}

test('shop point helpers sign magnitudes, default only missing legacy mode to spending and reject malformed stored values',()=>{
 assert.equal(pointMode({price:100}),'spend');assert.equal(shopPointDelta({price:100}),-100);assert.equal(formatShopPoints({price:100}),'-100 P');
 assert.equal(formatShopPoints({price:200,pointMode:'spend'}),'-200 P');assert.equal(formatShopPoints({price:100,pointMode:'earn'}),'+100 P');assert.equal(formatShopPoints({price:0}),'0 P');
 for(const item of [{price:100,pointMode:'bonus'},{price:100,pointMode:null},{price:-100,pointMode:'spend'},{price:-100,pointMode:'earn'},{price:0,pointMode:'earn'},{price:100001},{price:1.5},{price:'100'},{price:NaN}])assert.throws(()=>shopPointDelta(item));
});

test('teacher item settings retain existing magnitude/mode on partial saves, validate modes and allow legacy zero spending',()=>{
 const s=fixture();
 assert.deepEqual(settingData(s,'items','legacy',{name:'기존',price:20},undefined),{name:'기존',price:20,active:true,pointMode:'spend',needDate:false});
 assert.equal(settingData(s,'items','free',{name:'무료',price:0},undefined).price,0);
 const old=s.items[0],partial=settingData(s,'items',old.id,{active:false},old);assert.equal(partial.pointMode,'earn');assert.equal(partial.price,100);
 assert.equal(settingData(s,'items',old.id,{pointMode:'spend'},old).pointMode,'spend');
 for(const data of [{pointMode:null},{pointMode:'bonus'},{price:-100},{price:0},{price:100001}])assert.throws(()=>settingData(s,'items',old.id,data,old));
 rejectsUnchanged(s,()=>command(s,'student1','save',{table:'items',id:'activity',version:1,data:{price:1000,pointMode:'earn'}},'forged-save',submittedAt),/교사/);
});

test('earning request reserves nothing and teacher approval grants once with approval-time expiry and a grant notification',()=>{
 const s=fixture(),request=submit(s);
 assert.equal(request.pointMode,'earn');assert.equal(request.price,100);assert.deepEqual(request.allocations,[]);assert.deepEqual(balance(s,'student1',submittedAt),{available:0,reserved:0});assert.equal(s.lots.length,0);
 assert.deepEqual(s.events.map(row=>[row.type,row.amount]),[['earnRequest',0]]);assert.equal(s.inbox.length,0);
 process(s,request,'approved');
 assert.deepEqual(balance(s,'student1',approvedAt),{available:100,reserved:0});assert.equal(s.lots.length,1);assert.equal(s.lots[0].acquiredAt,approvedAt);assert.equal(s.lots[0].expiresAt,expiry(approvedAt));
 assert.equal(s.events.filter(row=>row.type==='grant').length,1);assert.equal(s.events.at(-1)?.amount,100);assert.equal(s.events.at(-1)?.requestId,request.id);assert.equal(s.inbox.at(-1)?.category,'grant');assert.equal(request.status,'approved');
 const after=structuredClone(s);command(s,'teacher','requestStatus',{id:request.id,status:'approved',version:1,reason:'합성 확인'},'process',approvedAt);assert.deepEqual(s,after);
 rejectsUnchanged(s,()=>command(s,'teacher','requestStatus',{id:request.id,status:'approved',version:1},'another-approval',approvedAt),/이미 처리/);
});

test('earning rejection and owner cancellation never grant, refund or reserve points',()=>{
 for(const status of ['rejected','cancelled']){
  const s=fixture(),request=submit(s),beforeLots=structuredClone(s.lots);process(s,request,status,status==='cancelled'?'student1':'teacher');
  assert.deepEqual(s.lots,beforeLots);assert.deepEqual(balance(s,'student1',approvedAt),{available:0,reserved:0});assert.equal(s.events.at(-1)?.amount,0);assert.equal(s.events.filter(row=>row.type==='grant').length,0);
 }
});

test('earning and spending use immutable request snapshots after catalog edits or removal',()=>{
 const s=fixture(),request=submit(s);
 command(s,'teacher','save',{table:'items',id:'activity',version:1,data:{name:'이후 소모 항목',price:999,pointMode:'spend',active:false}},'edit-item',submittedAt+1);
 process(s,request,'approved');assert.equal(balance(s,'student1',approvedAt).available,100);assert.equal(s.events.at(-1)?.reason,'합성 활동 승인');assert.equal(request.price,100);assert.equal(request.pointMode,'earn');
 const legacy=fixture('spend',20);legacy.lots=[{id:'old',uid:'student1',total:50,available:50,reserved:0,spent:0,expired:0,acquiredAt:submittedAt-1,expiresAt:approvedAt+1000}];
 const spending=submit(legacy);delete spending.pointMode;
 command(legacy,'teacher','save',{table:'items',id:'activity',version:1,data:{price:999,pointMode:'earn'}},'change-to-earn',submittedAt+1);
 process(legacy,spending,'approved');assert.deepEqual(balance(legacy,'student1',approvedAt),{available:30,reserved:0});assert.equal(legacy.lots[0].spent,20);assert.equal(legacy.events.filter(row=>row.type==='grant').length,0);
});

test('students cannot approve or inject an earning mode/amount/target into requests or mutate another student request',()=>{
 const s=fixture(),request=submit(s);
 rejectsUnchanged(s,()=>process(s,request,'approved','student1'),/교사/);
 rejectsUnchanged(s,()=>process(s,request,'cancelled','student2'),/본인/);
 for(const p of [{itemId:'activity',pointMode:'earn'},{itemId:'activity',price:100000},{itemId:'activity',uid:'student2'}])rejectsUnchanged(s,()=>command(s,'student1','shop',p,'inject-'+Object.keys(p).at(-1),submittedAt),/허용되지/);
 rejectsUnchanged(s,()=>command(s,'teacher','shop',{itemId:'activity'},'teacher-request',submittedAt),/학생 계정/);
 rejectsUnchanged(s,()=>command(s,'teacher','requestStatus',{id:request.id,status:'approved',version:request.version,price:100000},'inject-approval',approvedAt),/허용되지/);
});

test('earning approval rejects inactive or deleted targets without partial credit',()=>{
 for(const change of [{active:false},{deletedAt:submittedAt+1}]){
  const s=fixture(),request=submit(s);Object.assign(s.members.find(row=>row.id==='student1')!,change);
  rejectsUnchanged(s,()=>process(s,request,'approved'),/활성 학생/);
  process(s,request,'rejected');assert.equal(request.status,'rejected');assert.equal(s.lots.length,0);
 }
});

test('invalid item and request modes, amounts or allocations fail before any monetary mutation',()=>{
 for(const patch of [{pointMode:'bad'},{price:-10},{price:0}]){const s=fixture();Object.assign(s.items[0],patch);rejectsUnchanged(s,()=>submit(s));}
 for(const patch of [{pointMode:'bad'},{price:-10},{price:0},{allocations:[{lotId:'anything',amount:100}]}]){const s=fixture(),request=submit(s);Object.assign(request,patch);rejectsUnchanged(s,()=>process(s,request,'approved'));}
 const s=fixture('spend',20);s.lots=[{id:'old',uid:'student1',total:50,available:50,reserved:0,spent:0,expired:0,acquiredAt:submittedAt-1,expiresAt:approvedAt+1000}];const request=submit(s);request.price=21;rejectsUnchanged(s,()=>process(s,request,'approved'),/金額|금액/);
});

test('earning requests share the outstanding request cap and cannot bypass stale status versions',()=>{
 const s=fixture();for(let i=0;i<20;i++)submit(s,'request-'+i);assert.equal(s.requests.length,20);assert.equal(s.lots.length,0);
 rejectsUnchanged(s,()=>submit(s,'overflow'),/20건/);
 const request=s.requests[0];rejectsUnchanged(s,()=>command(s,'teacher','requestStatus',{id:request.id,status:'approved',version:2},'stale',approvedAt),/변경/);
});
