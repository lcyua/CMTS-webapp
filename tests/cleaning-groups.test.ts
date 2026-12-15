import test from 'node:test';
import assert from 'node:assert/strict';
import {groupsOf,cleaningLabels,cleaningPoints,cleaningHasMember,removeCleaningMember,updateCleaningPlan} from '../src/cleaning-plan';
import type {RecordData} from '../src/domain';
import {encode,decode} from '../worker/store';

const members=[
 {id:'student1',role:'student',active:true},
 {id:'student2',role:'student',active:true},
 {id:'student3',role:'student',active:true},
 {id:'inactive',role:'student',active:false},
 {id:'archived',role:'student',active:true,deletedAt:1},
 {id:'teacher',role:'teacher',active:true}
];
const plan=():RecordData=>({id:'cleaning',kind:'cleaning',version:1,assignments:['student1','student2',''],labels:['교실 앞','교실 뒤','복도'],points:[10,20,0]});
const payload=(source:RecordData,groups=groupsOf(source)):RecordData=>({id:source.id,version:source.version,groups,labels:cleaningLabels(source),points:cleaningPoints(source)});
const update=(source:RecordData,raw:RecordData,teacher=true)=>updateCleaningPlan({plan:source,payload:raw,teacher,members});
function rejectsUnchanged(source:RecordData,raw:RecordData,teacher=true,pattern?:RegExp){
 const before=structuredClone(source),input=structuredClone(raw);
 if(pattern)assert.throws(()=>update(source,raw,teacher),pattern);else assert.throws(()=>update(source,raw,teacher));
 assert.deepEqual(source,before);assert.deepEqual(raw,input);
}

test('legacy plans normalize singleton groups, default labels and zero points without mutating stored metadata',()=>{
 const old={kind:'cleaning',assignments:['student1','','student2']},before=structuredClone(old);
 assert.deepEqual(groupsOf(old),[['student1'],[],['student2']]);assert.deepEqual(cleaningLabels(old),['구역 1','구역 2','구역 3']);assert.deepEqual(cleaningPoints(old),[0,0,0]);assert.deepEqual(old,before);
 const result=update(old,{assignments:['student2','','student1']});assert.deepEqual(result,{groups:[{uids:['student2']},{uids:[]},{uids:['student1']}],assignments:['student2','','student1']});
 assert.equal(Object.hasOwn(result,'labels'),false);assert.equal(Object.hasOwn(result,'points'),false);
});

test('a zone can contain several active students while assignments keeps the first student for old read clients',()=>{
 const source=plan(),raw:RecordData={...payload(source,[['student1','student2'],[],['student3']]),labels:[' 교실 앞 ','교실 뒤','복도'],points:[100,200,0]},before=structuredClone(source);
 const result=update(source,raw);assert.deepEqual(result,{groups:[{uids:['student1','student2']},{uids:[]},{uids:['student3']}],assignments:['student1','','student3'],labels:['교실 앞','교실 뒤','복도'],points:[100,200,0]});assert.deepEqual(source,before);
 result.groups[0].uids.push('unrelated');assert.deepEqual(raw.groups[0],['student1','student2'],'Returned arrays do not alias the submitted groups.');
});

test('delegated cleaner can append named zones and manage several students but cannot change old labels or any points',()=>{
 const source=plan(),raw={id:source.id,version:1,groups:[['student1','student2'],[],[],['student3']],labels:[...source.labels,'분리수거']};
 assert.deepEqual(update(source,raw,false),{groups:raw.groups.map(uids=>({uids:[...uids]})),assignments:['student1','','','student3'],labels:raw.labels,points:[10,20,0,0]});
 const identical={...raw,points:[10,20,0,0]};assert.deepEqual(update(source,identical,false).points,[10,20,0,0]);
 rejectsUnchanged(source,{...raw,labels:['새 이름','교실 뒤','복도','분리수거']},false,/교사/);
 rejectsUnchanged(source,{...raw,points:[11,20,0,0]},false,/교사/);
 rejectsUnchanged(source,{...raw,points:[10,20,0,1]},false,/교사/);
 const spaced={...raw,labels:[' 교실 앞 ','교실 뒤','복도',' 분리수거 ']};assert.deepEqual(update(source,spaced,false).labels,raw.labels);
});

test('teacher can edit zone points while existing metadata is preserved when the payload omits it',()=>{
 const source=plan();assert.deepEqual(update(source,{id:source.id,version:1,groups:groupsOf(source)},true).points,[10,20,0]);
 assert.deepEqual(update(source,{...payload(source),points:[0,100000,500]}).points,[0,100000,500]);
 for(const points of [[-1,20,0],[1.5,20,0],['10',20,0],[NaN,20,0],[100001,20,0],[10,20],[10,20,0,0]])rejectsUnchanged(source,{...payload(source),points});
});

test('legacy writes cannot collapse multi-student zones or contradict the new group projection',()=>{
 const source:RecordData={...plan(),groups:[['student1','student2'],[],[]],assignments:['student1','','']};
 rejectsUnchanged(source,{id:source.id,version:1,assignments:['student1','','']},true,/최신 화면/);
 assert.deepEqual(groupsOf(update(source,payload(source))),groupsOf(source));
 rejectsUnchanged(source,{...payload(source),assignments:['student2','','']},true,/일치/);
 assert.deepEqual(groupsOf(update(source,{...payload(source),assignments:['student1','','']})),groupsOf(source));
});

test('duplicate, inactive, deleted, nonstudent and malformed assignments reject without partial updates',()=>{
 const source=plan();
 for(const groups of [
  [['student1','student1'],[],[]],
  [['student1'],['student1'],[]],
  [['inactive'],[],[]],
  [['archived'],[],[]],
  [['teacher'],[],[]],
  [['unknown'],[],[]],
  [[''],[],[]],
  [['has/slash'],[],[]],
  [['student1'],null,[]],
  ['student1',[],[]]
 ])rejectsUnchanged(source,{...payload(source),groups});
});

test('zone deletion, unnamed append and duplicate or invalid names reject while sixty-zone limit is enforced',()=>{
 const source=plan();
 rejectsUnchanged(source,{id:source.id,groups:[['student1']],labels:['교실 앞']},true,/삭제/);
 rejectsUnchanged(source,{id:source.id,groups:[...groupsOf(source),[]]},false,/이름/);
 for(const labels of [['','교실 뒤','복도'],[' 교실 뒤 ','교실 뒤','복도'],['x'.repeat(101),'교실 뒤','복도'],['교실\u0000앞','교실 뒤','복도'],['교실 앞','교실 뒤']])rejectsUnchanged(source,{...payload(source),labels});
 const groups=Array.from({length:60},()=>[] as string[]),labels=groups.map((_,index)=>source.labels[index]??`새 구역 ${index+1}`);
 assert.equal(update(source,{id:source.id,groups,labels},false).groups.length,60,'A delegated cleaner may add up to the normal zone limit.');
 rejectsUnchanged(source,{id:source.id,groups:[...groups,[]],labels:[...labels,'구역 61']},true,/60/);
});

test('sixty distinct students can share a zone and a sixty-first assignment is rejected',()=>{
 const many=Array.from({length:61},(_,index)=>({id:`student_${index}`,role:'student',active:true}));
 const source={id:'cleaning',kind:'cleaning',version:1,assignments:['']};
 const raw={id:'cleaning',groups:[many.slice(0,60).map(member=>member.id)],labels:['교실']};
 assert.equal(updateCleaningPlan({plan:source,payload:raw,teacher:true,members:many}).groups[0].uids.length,60);
 assert.throws(()=>updateCleaningPlan({plan:source,payload:{...raw,groups:[many.map(member=>member.id)]},teacher:true,members:many}),/60/);
});

test('member removal finds nonrepresentative peers and preserves every other assignment, label and point',()=>{
 const source:RecordData={...plan(),groups:[['student1','student2'],['student3'],[]],assignments:['student1','student3','']},before=structuredClone(source);
 assert.equal(cleaningHasMember(source,'student2'),true);assert.equal(cleaningHasMember(source,'missing'),false);
 assert.deepEqual(removeCleaningMember(source,'student2'),{groups:[{uids:['student1']},{uids:['student3']},{uids:[]}],assignments:['student1','student3','']});
 assert.deepEqual(removeCleaningMember(source,'student1'),{groups:[{uids:['student2']},{uids:['student3']},{uids:[]}],assignments:['student2','student3','']});
 assert.deepEqual(source,before);assert.deepEqual(source.points,[10,20,0]);
 const legacy=plan();assert.deepEqual(removeCleaningMember(legacy,'student1'),{groups:[{uids:[]},{uids:['student2']},{uids:[]}],assignments:['','student2','']});
});

test('stored malformed group and point metadata and unknown input keys fail closed',()=>{
 const source=plan();
 for(const broken of [{...source,groups:'broken'},{...source,groups:[['student1'],['bad/id'],[]]},{...source,points:[1]},{...source,labels:['교실']}])assert.throws(()=>update(broken,payload(source)));
 rejectsUnchanged(source,{...payload(source),active:true});assert.throws(()=>update({...source,kind:'seat'},payload(source)),/청소/);
});


test('canonical groups use Firestore-safe maps and readers normalize stored, transport and legacy shapes',()=>{
 const source=plan(),input=payload(source,[['student1','student2'],[],['student3']]),result=update(source,input);
 assert.deepEqual(result.groups,[{uids:['student1','student2']},{uids:[]},{uids:['student3']}]);
 assert.deepEqual(groupsOf(result),input.groups);
 const encoded=encode({...source,...result});
 function assertNoNestedArrays(value:any):void{
  if(value.arrayValue){for(const child of value.arrayValue.values||[]){assert.equal(Object.hasOwn(child,'arrayValue'),false,'Firestore arrays cannot directly contain arrays.');assertNoNestedArrays(child);}}
  if(value.mapValue)for(const child of Object.values(value.mapValue.fields||{}))assertNoNestedArrays(child);
 }
 assertNoNestedArrays(encoded);
 assert.deepEqual(groupsOf(decode(encoded)),input.groups);
 const removed=removeCleaningMember({...source,...result},'student1');assertNoNestedArrays(encode(removed));assert.deepEqual(groupsOf(removed),[['student2'],[],['student3']]);
 for(const groups of [[{uids:['student1'],unknown:true}],[{uids:'student1'}],[{members:['student1']}],[null]])assert.throws(()=>groupsOf({assignments:['student1'],groups}));
 // Stored maps are read-only input compatibility, not an additional command-payload shape.
 rejectsUnchanged(source,{...input,groups:result.groups});
});
