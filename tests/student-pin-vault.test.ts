import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../src/seed';
import type {State} from '../src/domain';
import {digest} from '../worker/credentials';
import {Store,Conflict,encode,type Document} from '../worker/store';
import {StateRepository} from '../worker/state-repository';
import {studentPinBinding,studentPinVaultPath,sealStudentPin,openStudentPin,captureVerifiedStudentPin,revealStudentPin,validateStudentPinViewInput} from '../worker/student-pin-vault';

const classId='vault-test',statePath=`classes/${classId}/private/state`,pepper='synthetic-vault-secret-'.repeat(3);
const account={uid:'student1',studentNo:'01101',active:true,scheme:'firebase-password-v1',salt:'a'.repeat(32),authEmail:'student1@students.wooriban-2027.invalid',version:1,createdAt:100};
const snapshot={uid:'student1',version:1,previousStudentNo:'01101'};
const accountPath=async()=>`classes/${classId}/pinAccounts/${await digest(classId+':01101')}`;
class MemoryStore extends Store{
 docs=new Map<string,Document>();sequence=0;reads:string[]=[];commits:unknown[][]=[];beforeCommit:(()=>void)|undefined;
 constructor(){super('demo-vault',async()=>{throw Error('No external access');});this.set(statePath,seed());}
 set(path:string,value:unknown){this.docs.set(path,{name:`${this.base.slice(this.base.indexOf('projects/'))}/${path}`,fields:encode(value).mapValue.fields,updateTime:String(++this.sequence)});}
 read(path:string){return this.value(this.docs.get(path)||null);}
 state(){return this.read(statePath) as State;}
 override async get(path:string){this.reads.push(path);return structuredClone(this.docs.get(path)||null);}
 override async getMany(paths:string[]){return Promise.all(paths.map(path=>this.get(path)));}
 override async request(url:string,init:RequestInit={}){
  assert.ok(url.endsWith(':commit'),'Only synthetic commits are allowed');const writes=JSON.parse(String(init.body)).writes as any[];
  const hook=this.beforeCommit;this.beforeCommit=undefined;hook?.();
  const path=(write:any)=>(write.verify||write.update.name).split('/documents/')[1];
  for(const write of writes){const current=this.docs.get(path(write)),condition=write.currentDocument;if(condition.updateTime?current?.updateTime!==condition.updateTime:condition.exists===false?!!current:!current)throw new Conflict();}
  for(const write of writes)if(write.update)this.set(path(write),this.value({fields:write.update.fields} as Document));
  this.commits.push(structuredClone(writes));return Response.json({writeResults:writes.map(()=>({updateTime:String(this.sequence)}))});
 }
}
async function fixture(){const store=new MemoryStore();store.set(await accountPath(),account);return {store,repo:new StateRepository(store,classId)};}
const audits=(store:MemoryStore)=>[...store.docs.keys()].filter(path=>path.includes('/pinViewAudits/')).map(path=>store.read(path));

test('PIN escrow uses randomized authenticated encryption and preserves four-digit leading zeros',async()=>{
 const one=await sealStudentPin(classId,account,'0001',pepper,1000,'login'),two=await sealStudentPin(classId,account,'0001',pepper,1000,'login');
 assert.notEqual(one.iv,two.iv);assert.notEqual(one.ciphertext,two.ciphertext);assert.equal(one.ciphertext.length,40);assert.equal(one.iv.length,24);
 assert.equal(await openStudentPin(classId,account,one,pepper),'0001');
 assert.equal(await openStudentPin(classId,account,one,'other-secret-'.repeat(4)),null);
 assert.equal(await openStudentPin('other-class',account,one,pepper),null);
 assert.equal(await openStudentPin(classId,{...account,salt:'b'.repeat(32)},one,pepper),null);
 assert.equal(await openStudentPin(classId,{...account,uid:'student2',authEmail:'student2@students.wooriban-2027.invalid'},one,pepper),null);
 for(const change of [{ciphertext:'0'.repeat(40)},{iv:'0'.repeat(24)},{ciphertext:'invalid'},{binding:'b'.repeat(64)},{keyVersion:2},{pin:'0001'},{source:'unknown'},{capturedAt:-1}])assert.equal(await openStudentPin(classId,account,{...one,...change},pepper),null);
 assert.equal(await openStudentPin(classId,account,null,pepper),null);
 assert.doesNotMatch(JSON.stringify(one),/"0001"|"pin"|"pepper"|"salt"|"verifier"|"authEmail"/);
 await assert.rejects(sealStudentPin(classId,account,'123',pepper));await assert.rejects(sealStudentPin(classId,account,'1234','too short'));
});

test('escrow binding survives metadata edits but changes whenever the credential itself changes',async()=>{
 const value=await sealStudentPin(classId,account,'2468',pepper),changed={...account,studentNo:'00101',version:8,active:false,loginRevision:'f'.repeat(64)};
 assert.equal(await studentPinBinding(classId,changed),await studentPinBinding(classId,account));assert.equal(await openStudentPin(classId,changed,value,pepper),'2468');
 const replacement={...changed,active:true,scheme:'pin-hmac-v2',salt:'b'.repeat(32),verifier:'c'.repeat(64),loginRevision:'d'.repeat(64)};
 assert.notEqual(await studentPinBinding(classId,replacement),await studentPinBinding(classId,account));assert.equal(await openStudentPin(classId,replacement,value,pepper),null);
});

test('successful verified-login capture stores only ciphertext and teacher view writes a metadata-only access audit',async()=>{
 const {store,repo}=await fixture();const before=structuredClone(store.state());
 await captureVerifiedStudentPin(repo,account,'2468',pepper,1000);
 const path=await studentPinVaultPath(classId,account.uid),vault=store.read(path);assert.equal(vault.source,'login');assert.equal(await openStudentPin(classId,account,vault,pepper),'2468');assert.deepEqual(store.state(),before);
 assert.deepEqual(await revealStudentPin(repo,'teacher',snapshot,pepper,2000),{available:true,pin:'2468'});
 assert.deepEqual(audits(store),[{actor:'teacher',uid:'student1',action:'studentPinView',available:true,at:2000}]);
 assert.doesNotMatch(JSON.stringify([...store.docs.values()]),/"2468"|"newPin"|"currentPin"/);
 assert.doesNotMatch(JSON.stringify(store.commits),/"2468"|"newPin"|"currentPin"/);
});

test('original unrecorded and corrupt PINs report unavailable without changing any account',async()=>{
 const {store,repo}=await fixture();const before=structuredClone(store.read(await accountPath()));
 assert.deepEqual(await revealStudentPin(repo,'teacher',snapshot,pepper,1000),{available:false});
 store.set(await studentPinVaultPath(classId,'student1'),{uid:'student1',pin:'secret-should-not-be-returned'});
 assert.deepEqual(await revealStudentPin(repo,'teacher',snapshot,pepper,2000),{available:false});assert.deepEqual(store.read(await accountPath()),before);
 assert.equal(audits(store).length,2);assert.ok(audits(store).every(entry=>entry.available===false));
});

test('student callers and stale, archived or inactive profiles cannot read credentials or vault',async()=>{
 for(const actor of ['student1','student2','missing']){
  const {store,repo}=await fixture();store.reads=[];await assert.rejects(revealStudentPin(repo,actor,snapshot,pepper),/교사|활성 학급/);assert.ok(store.reads.every(path=>path===statePath));assert.equal(store.commits.length,0);
 }
 for(const alteration of ['version','studentNo','deleted','inactive']){
  const {store,repo}=await fixture(),state=store.state(),member=state.members.find(member=>member.id==='student1')!;
  if(alteration==='version')member.profileVersion=2;if(alteration==='studentNo')member.studentNo='00101';if(alteration==='deleted')member.deletedAt=100;if(alteration==='inactive')member.active=false;store.set(statePath,state);store.reads=[];
  await assert.rejects(revealStudentPin(repo,'teacher',snapshot,pepper));assert.ok(store.reads.every(path=>path===statePath));assert.equal(store.commits.length,0);
 }
 for(const value of [{...snapshot,pin:'1234'},{...snapshot,version:0},{...snapshot,previousStudentNo:1101},null,[]])assert.throws(()=>validateStudentPinViewInput(value));
});

test('a reset racing login capture cannot save the formerly valid PIN under the new credential',async()=>{
 const {store,repo}=await fixture();
 // Change both the credential and member revision at the transaction boundary.
 store.beforeCommit=()=>{const state=store.state();state.members.find(member=>member.id==='student1')!.loginRevision='d'.repeat(64);store.set(statePath,state);store.set(storeAccountPath,{...account,scheme:'pin-hmac-v2',version:2,salt:'b'.repeat(32),verifier:'c'.repeat(64),loginRevision:'d'.repeat(64)});};
 const storeAccountPath=await accountPath();await assert.rejects(captureVerifiedStudentPin(repo,account,'2468',pepper,1000),/변경/);
 assert.equal(store.read(await studentPinVaultPath(classId,'student1')),null);assert.equal(store.commits.length,0);
});

test('reveal rechecks teacher rights and selected profile after a concurrent write, before returning any PIN',async()=>{
 for(const mutation of ['teacher','reset']){
  const {store,repo}=await fixture();await captureVerifiedStudentPin(repo,account,'2468',pepper,1000);const commits=store.commits.length;
  store.beforeCommit=()=>{const state=store.state();if(mutation==='teacher')state.members.find(member=>member.id==='teacher')!.active=false;else state.members.find(member=>member.id==='student1')!.profileVersion=2;store.set(statePath,state);};
  await assert.rejects(revealStudentPin(repo,'teacher',snapshot,pepper,2000));assert.equal(store.commits.length,commits);assert.equal(audits(store).length,0);
 }
});

test('teacher reveal has a durable thirty-per-minute gate and stale login snapshots never capture',async()=>{
 const {store,repo}=await fixture();for(let index=0;index<30;index++)assert.deepEqual(await revealStudentPin(repo,'teacher',snapshot,pepper,1000+index),{available:false});
 await assert.rejects(revealStudentPin(repo,'teacher',snapshot,pepper,2000),error=>(error as any).status===429);assert.equal(audits(store).length,30);
 assert.deepEqual(await revealStudentPin(repo,'teacher',snapshot,pepper,61000),{available:false});
 await assert.rejects(captureVerifiedStudentPin(repo,{...account,version:2},'2468',pepper,62000),/변경/);
 const state=store.state();state.members.find(member=>member.id==='student1')!.active=false;store.set(statePath,state);await assert.rejects(captureVerifiedStudentPin(repo,account,'2468',pepper,62000),/변경/);
 assert.equal(store.read(await studentPinVaultPath(classId,'student1')),null);
});
