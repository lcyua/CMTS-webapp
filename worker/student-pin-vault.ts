import type {RecordData,State} from '../src/domain';
import {digest} from './credentials';
import {Conflict,encode,type Document} from './store';
import type {StateRepository,Write} from './state-repository';

export type StudentPinSource='login'|'teacher-change'|'self-change';
export type StudentPinResult={available:false}|{available:true;pin:string};
export class StudentPinViewRateLimitError extends Error{readonly status=429;constructor(){super('PIN 확인 요청이 많습니다. 1분 뒤 다시 시도하세요.');}}
const bytes=(value:string)=>new TextEncoder().encode(value);
const hex=(value:ArrayBuffer|Uint8Array)=>Array.from(value instanceof Uint8Array?value:new Uint8Array(value),n=>n.toString(16).padStart(2,'0')).join('');
const unhex=(value:string)=>Uint8Array.from(value.match(/../g)||[],part=>parseInt(part,16));
const id=/^[-A-Za-z0-9_]{1,300}$/,classPattern=/^[-A-Za-z0-9_]{1,80}$/,hash=/^[a-f0-9]{64}$/;
const unavailable=():StudentPinResult=>({available:false});
const stale=()=>Error('학생 로그인 정보가 변경되었습니다. 새로 로그인해 주세요.');
function identity(classId:string,account:RecordData){
 if(!classPattern.test(classId)||!account||typeof account.uid!=='string'||!id.test(account.uid)||typeof account.studentNo!=='string'||!/^\d{1,30}$/.test(account.studentNo)||typeof account.active!=='boolean'||!['firebase-password-v1','pin-hmac-v2'].includes(account.scheme)||typeof account.salt!=='string'||!/^[a-f0-9]{32}$/.test(account.salt)||account.authEmail!==`${account.uid}@students.wooriban-2027.invalid`||!Number.isSafeInteger(account.version)||account.version<1||account.version>2147483647)throw Error('학생 로그인 정보를 확인할 수 없습니다.');
 if(account.scheme==='pin-hmac-v2'&&(typeof account.verifier!=='string'||!hash.test(account.verifier)||typeof account.loginRevision!=='string'||!hash.test(account.loginRevision)))throw Error('학생 로그인 정보를 확인할 수 없습니다.');
 return [classId,account.uid,account.scheme,account.salt,account.scheme==='pin-hmac-v2'?account.verifier:null,account.authEmail];
}
const currentIdentity=(account:RecordData)=>JSON.stringify(['uid','studentNo','active','scheme','salt','verifier','loginRevision','authEmail','version'].map(key=>account[key]??null));
async function vaultKey(classId:string,pepper:string){
 if(typeof pepper!=='string'||pepper.length<32)throw Error('PIN 보관 서버 설정을 확인하세요.');
 const material=await crypto.subtle.importKey('raw',bytes(pepper),'HKDF',false,['deriveKey']);
 return crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:bytes('wooriban-student-pin-vault-v1'),info:bytes(JSON.stringify(['wooriban-student-pin-encryption-v1',classId]))},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
export async function studentPinVaultPath(classId:string,uid:string){
 if(!classPattern.test(classId)||!id.test(uid))throw Error('학생정보를 확인하세요.');
 return `classes/${classId}/studentPinVault/${await digest(uid)}`;
}
export async function studentPinBinding(classId:string,account:RecordData){return digest(JSON.stringify(['wooriban-student-pin-binding-v1',...identity(classId,account)]));}
const aad=(classId:string,uid:string,binding:string)=>bytes(JSON.stringify(['wooriban-student-pin-vault-v1',classId,uid,binding]));
/** This value belongs only in the private vault collection, never the class state or a command receipt. */
export async function sealStudentPin(classId:string,account:RecordData,pin:string,pepper:string,now=Date.now(),source:StudentPinSource='teacher-change'):Promise<RecordData>{
 if(typeof pin!=='string'||!/^\d{4}$/.test(pin)||!Number.isSafeInteger(now)||now<0||!['login','teacher-change','self-change'].includes(source))throw Error('PIN 보관 입력을 확인하세요.');
 const binding=await studentPinBinding(classId,account),iv=crypto.getRandomValues(new Uint8Array(12));
 const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(classId,account.uid,binding),tagLength:128},await vaultKey(classId,pepper),bytes(pin));
 return {uid:account.uid,keyVersion:1,binding,iv:hex(iv),ciphertext:hex(ciphertext),capturedAt:now,source};
}
export async function openStudentPin(classId:string,account:RecordData,value:RecordData|null,pepper:string):Promise<string|null>{
 try{
  const binding=await studentPinBinding(classId,account);
  if(!value||Object.keys(value).length!==7||Object.keys(value).some(key=>!['uid','keyVersion','binding','iv','ciphertext','capturedAt','source'].includes(key)))return null;
  if(value.uid!==account.uid||value.keyVersion!==1||value.binding!==binding||typeof value.iv!=='string'||!/^[a-f0-9]{24}$/.test(value.iv)||typeof value.ciphertext!=='string'||!/^[a-f0-9]{40}$/.test(value.ciphertext)||!Number.isSafeInteger(value.capturedAt)||value.capturedAt<0||!['login','teacher-change','self-change'].includes(value.source))return null;
  const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:unhex(value.iv),additionalData:aad(classId,account.uid,binding),tagLength:128},await vaultKey(classId,pepper),unhex(value.ciphertext));
  const pin=new TextDecoder('utf-8',{fatal:true}).decode(raw);return /^\d{4}$/.test(pin)?pin:null;
 }catch{return null;}
}
export async function prepareStudentPinVaultWrite(classId:string,account:RecordData,pin:string,pepper:string,now:number,previous:Document|null,source:StudentPinSource='teacher-change'):Promise<Write>{
 return {path:await studentPinVaultPath(classId,account.uid),value:await sealStudentPin(classId,account,pin,pepper,now,source),previous};
}
const documentName=(repository:StateRepository,path:string)=>`projects/${repository.store.project}/databases/(default)/documents/${path}`;
const verify=(repository:StateRepository,path:string,previous:Document|null)=>({verify:documentName(repository,path),currentDocument:previous?{updateTime:previous.updateTime}:{exists:false}});
const update=(repository:StateRepository,path:string,value:unknown,previous:Document|null)=>({update:{name:documentName(repository,path),fields:encode(value).mapValue.fields},currentDocument:previous?{updateTime:previous.updateTime}:{exists:false}});
async function commit(repository:StateRepository,writes:unknown[]){await repository.store.request(`${repository.store.base}:commit`,{method:'POST',body:JSON.stringify({writes})});}
function activeStudent(state:State,account:RecordData){
 const member=state.members.find(member=>member.id===account.uid&&member.role==='student');
 if(!member?.active||member.deletedAt!==undefined||member.studentNo!==account.studentNo||!account.active||account.scheme==='pin-hmac-v2'&&account.loginRevision!==member.loginRevision)throw stale();
 return member;
}
/** Call only after this exact credential has successfully verified the submitted PIN. */
export async function captureVerifiedStudentPin(repository:StateRepository,expectedAccount:RecordData,pin:string,pepper:string,now=Date.now()):Promise<void>{
 identity(repository.classId,expectedAccount);if(!expectedAccount.active)throw stale();
 const accountPath=`classes/${repository.classId}/pinAccounts/${await digest(repository.classId+':'+expectedAccount.studentNo)}`,vaultPath=await studentPinVaultPath(repository.classId,expectedAccount.uid);
 for(let attempt=0;attempt<8;attempt++){
  const [stateDoc,accountDoc,vaultDoc]=await repository.store.getMany([repository.statePath,accountPath,vaultPath]);
  const state=repository.store.value(stateDoc) as State|null,account=repository.store.value(accountDoc);
  if(!state||!account||currentIdentity(account)!==currentIdentity(expectedAccount))throw stale();
  identity(repository.classId,account);activeStudent(state,account);
  const sealed=await sealStudentPin(repository.classId,account,pin,pepper,now,'login');
  try{await commit(repository,[verify(repository,repository.statePath,stateDoc),verify(repository,accountPath,accountDoc),update(repository,vaultPath,sealed,vaultDoc)]);return;}catch(error){if(!(error instanceof Conflict))throw error;}
 }
 throw Error('다른 로그인 요청이 처리 중입니다. 잠시 후 다시 시도하세요.');
}
export function validateStudentPinViewInput(raw:unknown):asserts raw is {uid:string;version:number;previousStudentNo:string}{
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||![Object.prototype,null].includes(Object.getPrototypeOf(raw)))throw Error('학생정보를 확인하세요.');const value=raw as RecordData;
 if(Object.keys(value).length!==3||Object.keys(value).some(key=>!['uid','version','previousStudentNo'].includes(key))||typeof value.uid!=='string'||!id.test(value.uid)||!Number.isSafeInteger(value.version)||value.version<1||value.version>2147483647||typeof value.previousStudentNo!=='string'||!/^\d{1,30}$/.test(value.previousStudentNo))throw Error('학생정보를 다시 불러온 뒤 PIN을 확인해 주세요.');
}
/** Authorization, credential freshness and metadata-only access audit share one CAS commit. */
export async function revealStudentPin(repository:StateRepository,actor:string,raw:unknown,pepper:string,now=Date.now()):Promise<StudentPinResult>{
 validateStudentPinViewInput(raw);if(!Number.isSafeInteger(now)||now<0)throw Error('요청 시간을 확인하세요.');
 const accountPath=`classes/${repository.classId}/pinAccounts/${await digest(repository.classId+':'+raw.previousStudentNo)}`,vaultPath=await studentPinVaultPath(repository.classId,raw.uid),gatePath=`classes/${repository.classId}/pinViewGates/${await digest(actor)}`,auditPath=`classes/${repository.classId}/pinViewAudits/${crypto.randomUUID()}`;
 for(let attempt=0;attempt<8;attempt++){
  // Check the role and selected profile before reading private credential collections.
  const stateDoc=await repository.store.get(repository.statePath),state=repository.store.value(stateDoc) as State|null;
  if(!state)throw Error('학급이 설정되지 않았습니다.');const me=repository.authorizeMember(state,actor);if(me.role!=='teacher')throw Error('교사 권한이 필요합니다.');
  const member=state.members.find(member=>member.id===raw.uid&&member.role==='student');
  if(!member?.active||member.deletedAt!==undefined)throw Error('활성 학생의 PIN만 확인할 수 있습니다.');
  if((member.profileVersion??1)!==raw.version||member.studentNo!==raw.previousStudentNo)throw Error('학생정보가 변경되었습니다. 최신 정보를 다시 불러오세요.');
  const [accountDoc,vaultDoc,gateDoc]=await repository.store.getMany([accountPath,vaultPath,gatePath]),account=repository.store.value(accountDoc),gate=repository.store.value(gateDoc);
  const count=gate&&Number.isSafeInteger(gate.start)&&gate.start<=now&&now<gate.start+60000&&Number.isSafeInteger(gate.count)&&gate.count>=0?gate.count:0,start=count?gate.start:now;
  if(count>=30)throw new StudentPinViewRateLimitError();
  let result:StudentPinResult=unavailable();
  try{identity(repository.classId,account);activeStudent(state,account);if(account.uid===raw.uid){const pin=await openStudentPin(repository.classId,account,repository.store.value(vaultDoc),pepper);if(pin!==null)result={available:true,pin};}}catch{/* Corrupt or absent escrow is unavailable; never expose ciphertext or key material. */}
  const audit={actor,uid:raw.uid,action:'studentPinView',available:result.available,at:now};
  try{await commit(repository,[verify(repository,repository.statePath,stateDoc),verify(repository,accountPath,accountDoc),verify(repository,vaultPath,vaultDoc),update(repository,gatePath,{start,count:count+1},gateDoc),update(repository,auditPath,audit,null)]);return result;}catch(error){if(!(error instanceof Conflict))throw error;}
 }
 throw Error('다른 요청이 처리 중입니다. 최신 정보를 다시 불러오세요.');
}
