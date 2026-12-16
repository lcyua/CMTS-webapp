import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../src/seed';
import {applyLeadership,leadershipRole,leadershipTitle,validateLeadershipInput,isLeadershipRole,type LeadershipInput} from '../src/leadership';
import type {State} from '../src/domain';

function input(s:State):LeadershipInput{return {president:leadershipRole(s,'president'),vicePresident:leadershipRole(s,'vicePresident')};}
function reject(s:State,payload:unknown,pattern?:RegExp){const before=structuredClone(s);if(pattern)assert.throws(()=>applyLeadership(s,payload,1234),pattern);else assert.throws(()=>applyLeadership(s,payload,1234));assert.deepEqual(s,before);}

test('leadership read has no side effect and reuses legacy role ID/version/amount',()=>{
 const s=seed(),before=structuredClone(s),president=leadershipRole(s,'president'),deputy=leadershipRole(s,'vicePresident');
 assert.deepEqual(president,{uid:'student1',points:30,roleId:'r1',version:1});assert.deepEqual(deputy,{uid:'',points:0,roleId:null,version:null});assert.deepEqual(s,before);
 assert.equal(isLeadershipRole(s.roles[0]),true);assert.equal(isLeadershipRole(s.roles[1]),false);assert.equal(isLeadershipRole({id:'class-vice-president'}),true);assert.equal(isLeadershipRole({kind:'vicePresident'}),true);
});

test('atomic role update preserves unrelated roles and existing payout history without granting points',()=>{
 const s=seed(),before=structuredClone(s),p=input(s);p.president.points=70;p.vicePresident={uid:'student2',points:40,roleId:null,version:null};
 s.payouts=[{id:'2026-12_r1_student1',uid:'student1',roleId:'r1',month:'2026-12',amount:30,at:10}];const payouts=structuredClone(s.payouts);
 const roles=applyLeadership(s,p,1234);
 assert.deepEqual(roles.find(r=>r.id==='r1'),{...before.roles[0],kind:'president',points:70,version:2,updatedAt:1234});
 assert.deepEqual(roles.find(r=>r.id==='class-vice-president'),{id:'class-vice-president',kind:'vicePresident',name:'학급 부실장',points:40,uids:['student2'],active:true,version:1,createdAt:1234,updatedAt:1234});
 assert.deepEqual(roles.find(r=>r.id==='r2'),before.roles[1]);assert.deepEqual(s.roles,before.roles);assert.deepEqual(s.payouts,payouts);assert.deepEqual(s.lots,before.lots);assert.deepEqual(s.members,before.members);
});

test('zero-point leadership and clearing a holder are valid and exact no-op preserves role version',()=>{
 const s=seed(),p=input(s);p.president.points=0;p.vicePresident.uid='student2';
 s.roles=applyLeadership(s,p,100);assert.equal(s.roles.find(r=>r.id==='r1')!.active,true);assert.equal(s.roles.find(r=>r.id==='r1')!.points,0);
 const stable=structuredClone(s.roles);s.roles=applyLeadership(s,input(s),200);assert.deepEqual(s.roles,stable);
 const clear=input(s);clear.president.uid='';s.roles=applyLeadership(s,clear,300);const role=s.roles.find(r=>r.id==='r1')!;assert.deepEqual(role.uids,[]);assert.equal(role.active,false);assert.equal(role.version,3);
});

test('both role versions and target students are checked before returning any changed role',()=>{
 for(const change of [
  (s:State,p:LeadershipInput)=>{p.vicePresident.version=1;},
  (s:State,p:LeadershipInput)=>{p.president.version=2;},
  (s:State,p:LeadershipInput)=>{p.president.roleId='r2';},
  (s:State,p:LeadershipInput)=>{p.vicePresident.uid='missing';},
  (s:State,p:LeadershipInput)=>{p.vicePresident.uid='teacher';},
  (s:State,p:LeadershipInput)=>{p.vicePresident.uid='student2';s.members.find(m=>m.id==='student2')!.active=false;},
  (s:State,p:LeadershipInput)=>{p.vicePresident.uid='student2';s.members.find(m=>m.id==='student2')!.deletedAt=1;},
  (s:State,p:LeadershipInput)=>{p.vicePresident.uid='student1';}
 ]){const s=seed(),p=input(s);p.president.points=75;change(s,p);reject(s,p);}
});

test('leadership input rejects forged extra fields, invalid amount/types, inconsistent snapshots and malformed UIDs',()=>{
 const s=seed(),p=input(s);
 const invalid=[null,[],{...p,active:true},{...p,president:{...p.president,points:-1}},{...p,president:{...p.president,points:1.5}},{...p,president:{...p.president,points:100001}},{...p,president:{...p.president,points:'30'}},{...p,president:{...p.president,uid:'../other'}},{...p,president:{...p.president,uids:['student1','student2']}},{...p,vicePresident:{...p.vicePresident,roleId:null,version:1}},{...p,vicePresident:{...p.vicePresident,roleId:'x',version:null}}];
 for(const value of invalid){assert.throws(()=>validateLeadershipInput(value));reject(s,value);}
});

test('ambiguous legacy roles and reserved-ID collisions cannot overwrite a different role',()=>{
 const s=seed();s.roles.push({...s.roles[0],id:'duplicate'});assert.throws(()=>leadershipRole(s,'president'),/중복/);
 const t=seed(),p=input(t);t.roles.push({id:'class-vice-president',name:'다른 역할',points:5,uids:[],active:true,version:1});reject(t,p,/ID/);
 const d=seed();d.roles.push({...d.roles[1],id:'r1'});assert.throws(()=>leadershipRole(d,'president'),/설정/);
 const u=seed();u.roles[0].uids=['student1','student2'];assert.throws(()=>leadershipRole(u,'president'),/설정/);
 const v=seed();v.roles[0].kind='vicePresident';assert.throws(()=>leadershipRole(v,'president'),/설정/);
});

test('swapping president and deputy preserves both original role IDs, increments snapshots and keeps delegation separate',()=>{
 const s=seed(),p=input(s);p.vicePresident.uid='student2';s.roles=applyLeadership(s,p,100);
 const before=structuredClone(s),swap=input(s);swap.president.uid='student2';swap.vicePresident.uid='student1';s.roles=applyLeadership(s,swap,200);
 assert.deepEqual(s.roles.find(r=>r.id==='r1')!.uids,['student2']);assert.deepEqual(s.roles.find(r=>r.id==='class-vice-president')!.uids,['student1']);assert.deepEqual(s.members,before.members);assert.equal(s.roles.find(r=>r.id==='r1')!.version,3);assert.equal(s.roles.find(r=>r.id==='class-vice-president')!.version,2);
});

test('leadership title is a safe display fallback and inactive legacy duplicates can be reused deterministically',()=>{
 const s=seed();assert.equal(leadershipTitle(s,'student1'),'실장');assert.equal(leadershipTitle(s,'student2'),'');
 s.roles.push({...s.roles[0],id:'duplicate'});assert.equal(leadershipTitle(s,'student1'),'');assert.throws(()=>leadershipRole(s,'president'),/중복/);
 s.roles.find(r=>r.id==='duplicate')!.active=false;assert.equal(leadershipTitle(s,'student1'),'실장');
 s.roles.find(r=>r.id==='r1')!.active=false;s.roles.find(r=>r.id==='duplicate')!.uids=['student1','student2'];
 const inactive=leadershipRole(s,'president');assert.equal(inactive.roleId,'duplicate');assert.equal(inactive.uid,'');assert.equal(leadershipTitle(s,'student1'),'');
 const p=input(s);p.president.uid='student2';const next=applyLeadership(s,p,1234);assert.deepEqual(next.find(r=>r.id==='duplicate')!.uids,['student2']);assert.equal(next.find(r=>r.id==='r1')!.active,false);
 const ready={...s,roles:next};assert.equal(leadershipTitle(ready,'student2'),'실장');assert.equal(leadershipRole(ready,'president').roleId,'duplicate');
 ready.roles.find(r=>r.id==='r1')!.active=true;assert.equal(leadershipTitle(ready,'student2'),'');assert.throws(()=>leadershipRole(ready,'president'),/중복/);
 const damaged=seed();damaged.roles[0].uids=['student1','student2'];assert.equal(leadershipTitle(damaged,'student1'),'');
});
