import test from 'node:test';
import assert from 'node:assert/strict';
import {command,visible} from '../src/domain';
import {seed} from '../src/seed';
import {loginStudentNumbers} from '../src/login-options';
const payload={uid:'student1',version:1,previousStudentNo:'01101',loginRevision:'a'.repeat(64)};

test('deleting a student archives their membership and frees current assignments while keeping identity and history',()=>{
 const state=seed(),student=state.members.find(member=>member.id==='student1')!,before=structuredClone(student);
 state.exams=[{id:'old-exam',uid:student.id,name:student.name,typeName:'이전 시험'}];const historical=structuredClone(state.exams),lots=structuredClone(state.lots);
 command(state,'teacher','memberDelete',payload,'delete',1000);
 assert.equal(student.id,before.id);assert.equal(student.name,before.name);assert.equal(student.studentNo,before.studentNo);assert.equal(student.active,false);assert.equal(student.deletedAt,1000);assert.equal(student.profileVersion,2);
 assert.equal(student.loginRevision,payload.loginRevision);assert.deepEqual(student.delegations,[]);
 assert.ok(state.plans.every(plan=>!plan.assignments.includes(student.id)));assert.ok(state.roles.every(role=>!role.uids.includes(student.id)));
 assert.deepEqual(state.exams,historical);assert.deepEqual(state.lots,lots);assert.deepEqual(loginStudentNumbers(state.members),['01102']);
 assert.throws(()=>visible(state,student.id),/비활성/);
 const dto=visible(state,'teacher').members.find(member=>member.id===student.id)!;assert.equal(dto.deletedAt,1000);assert.equal(dto.loginRevision,undefined);
});

test('restore reuses the existing account identity and rotates its login revision without restoring old delegated powers',()=>{
 const state=seed();command(state,'teacher','memberDelete',payload,'delete',1000);
 command(state,'teacher','memberRestore',{...payload,version:2,loginRevision:'b'.repeat(64)},'restore',2000);
 const student=state.members.find(member=>member.id===payload.uid)!;assert.equal(student.active,true);assert.equal(student.deletedAt,undefined);assert.equal(student.loginRevision,'b'.repeat(64));assert.equal(student.profileVersion,3);assert.deepEqual(student.delegations,[]);
 assert.deepEqual(loginStudentNumbers(state.members),['01101','01102']);
});

test('membership changes reject role escalation, stale snapshots and deletion bypasses before mutation',()=>{
 for(const action of ['memberDelete','memberRestore','memberPassword']){
  const state=seed(),before=structuredClone(state);
  assert.throws(()=>command(state,'student2',action,payload,'student'),/교사/);assert.deepEqual(state,before);
  assert.throws(()=>command(state,'teacher',action,{...payload,version:3},'stale'),/변경/);assert.deepEqual(state,before);
  assert.throws(()=>command(state,'teacher',action,{...payload,uid:'teacher'},'teacher'),/학생/);assert.deepEqual(state,before);
 }
 const state=seed();command(state,'teacher','memberDelete',payload,'delete');const before=structuredClone(state);
 assert.throws(()=>command(state,'teacher','member',{uid:'student1',active:true,delegations:[]},'bypass'),/복원/);assert.deepEqual(state,before);
 assert.throws(()=>command(state,'teacher','memberProfile',{uid:'student1',name:'이름',studentNo:'01101',previousStudentNo:'01101',version:2},'rename-deleted'),/복원/);assert.deepEqual(state,before);
});

test('password domain command records only revision metadata and changes only the selected active student',()=>{
 const state=seed(),other=structuredClone(state.members.find(member=>member.id==='student2'));
 command(state,'teacher','memberPassword',payload,'password',1000);
 const student=state.members.find(member=>member.id==='student1')!;assert.equal(student.loginRevision,payload.loginRevision);assert.equal(student.profileVersion,2);assert.deepEqual(state.members.find(member=>member.id==='student2'),other);
 assert.equal(student.studentNo,'01101');assert.equal(student.active,true);
 assert.doesNotMatch(JSON.stringify(state.audits),/newPin|verifier|pepper/);
 const before=structuredClone(state);command(state,'teacher','memberPassword',payload,'password',1000);assert.deepEqual(state,before);
});
