import type {RecordData,State} from '../src/domain';
import {validateStudentPasswordInput,validateOwnStudentPasswordInput,type StudentPasswordInput} from '../src/student-password';
import {digest} from './credentials';
import type {StateRepository,ExecuteOptions,Write} from './state-repository';
import {studentPinVaultPath,prepareStudentPinVaultWrite} from './student-pin-vault';

export const STUDENT_PIN_V2='pin-hmac-v2';
const hexPattern=/^[a-f0-9]{64}$/,saltPattern=/^[a-f0-9]{32}$/;
const version=(value:unknown)=>Number.isSafeInteger(value)&&Number(value)>0&&Number(value)<=2147483647;
const stamp=(value:unknown)=>value===undefined||Number.isSafeInteger(value)&&Number(value)>=0;
const hex=(value:ArrayBuffer)=>Array.from(new Uint8Array(value),byte=>byte.toString(16).padStart(2,'0')).join('');
const message=(uid:string,salt:string,pin:string)=>new TextEncoder().encode(JSON.stringify(['wooriban-pin-v2',uid,salt,pin]));

/** Shared metadata validation for both existing and explicitly changed credentials. */
export function studentCredential(value:RecordData|null,uid:string,studentNo:string):RecordData{
 if(typeof uid!=='string'||!/^[-A-Za-z0-9_]{1,300}$/.test(uid)||typeof studentNo!=='string'||!/^\d{1,30}$/.test(studentNo)||!value||value.uid!==uid||value.studentNo!==studentNo||typeof value.active!=='boolean'||!['firebase-password-v1',STUDENT_PIN_V2].includes(value.scheme)||!version(value.version)||typeof value.salt!=='string'||!saltPattern.test(value.salt)||typeof value.authEmail!=='string'||value.authEmail!==`${uid}@students.wooriban-2027.invalid`||!stamp(value.createdAt)||!stamp(value.updatedAt))throw Error('기존 학생 로그인 정보를 확인할 수 없습니다. 학생정보를 다시 불러오거나 운영자에게 문의하세요.');
 if(value.scheme===STUDENT_PIN_V2&&(typeof value.verifier!=='string'||!hexPattern.test(value.verifier)||typeof value.loginRevision!=='string'||!hexPattern.test(value.loginRevision)))throw Error('기존 학생 로그인 정보를 확인할 수 없습니다. 학생정보를 다시 불러오거나 운영자에게 문의하세요.');
 return value;
}

/** The pepper prevents a stolen database verifier from becoming an offline PIN oracle. */
export async function verifyStudentPinV2(pin:string,pepper:string,account:RecordData|null,uid?:string):Promise<boolean>{
 if(typeof pin!=='string'||!/^\d{4}$/.test(pin)||typeof pepper!=='string'||pepper.length<32||!account||account.scheme!==STUDENT_PIN_V2||account.active!==true||typeof account.uid!=='string'||uid!==undefined&&account.uid!==uid||typeof account.studentNo!=='string')return false;
 try{studentCredential(account,account.uid,account.studentNo);}catch{return false;}
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(pepper),{name:'HMAC',hash:'SHA-256'},false,['verify']);
 const signature=Uint8Array.from(account.verifier.match(/../g) as string[],part=>parseInt(part,16));
 return crypto.subtle.verify('HMAC',key,signature,message(account.uid,account.salt,pin));
}

/** Only a selected student's application PIN changes; Firebase UID and Auth password stay intact. */
export async function changeStudentPassword(repository:StateRepository,actor:string,raw:unknown,requestKey:string,pepper:string,now=Date.now(),other:ExecuteOptions={}){
 validateStudentPasswordInput(raw);
 return rotateStudentPassword(repository,actor,raw,requestKey,pepper,now,other);
}

async function rotateStudentPassword(repository:StateRepository,actor:string,raw:StudentPasswordInput,requestKey:string,pepper:string,now:number,other:ExecuteOptions,verifiedAccountUpdateTime?:string){
 if(typeof requestKey!=='string'||!/^[-A-Za-z0-9_]{1,120}$/.test(requestKey))throw Error('요청 키를 확인하세요.');
 if(typeof pepper!=='string'||pepper.length<32)throw Error('학생 비밀번호 변경 서버 설정을 확인하세요.');
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(pepper),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const sign=async(input:unknown)=>hex(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(JSON.stringify(input))));
 // Deterministic per request: exact retries remain idempotent, altered PINs change the opaque revision.
 const salt=(await sign(['student-password-salt-v2',repository.classId,actor,raw.uid,requestKey])).slice(0,32);
 const loginRevision=await sign(['student-password-revision-v2',repository.classId,actor,raw.uid,requestKey,raw.newPin]);
 const verifier=hex(await crypto.subtle.sign('HMAC',key,message(raw.uid,salt,raw.newPin)));
 const payload={uid:raw.uid,version:raw.version,previousStudentNo:raw.previousStudentNo,loginRevision};
 const accountPath=`classes/${repository.classId}/pinAccounts/${await digest(repository.classId+':'+raw.previousStudentNo)}`;
 const registryPath=`classes/${repository.classId}/pushUsers/${await digest(raw.uid)}`;
 const vaultPath=await studentPinVaultPath(repository.classId,raw.uid),self=verifiedAccountUpdateTime!==undefined;
 return repository.execute(actor,self?'memberPasswordSelf':'memberPassword',payload,requestKey,now,{
  extraPaths:[...new Set([accountPath,registryPath,vaultPath,...(other.extraPaths||[])])],
  plan:async context=>{
   const before=context.before.members.find(member=>member.id===raw.uid&&member.role==='student');
   const after=context.after.members.find(member=>member.id===raw.uid&&member.role==='student');
   if(!before?.active||before.deletedAt!==undefined||!after?.active||after.deletedAt!==undefined||before.studentNo!==raw.previousStudentNo||(before.profileVersion??1)!==raw.version||after.profileVersion!==raw.version+1||after.loginRevision!==loginRevision)throw Error('학생정보가 변경되었습니다. 최신 정보를 다시 불러오세요.');
   if(!context.docs.has(accountPath)||!context.docs.has(registryPath)||!context.docs.has(vaultPath))throw Error('학생 로그인 정보의 원자적 조회를 확인할 수 없습니다.');
   const accountDoc=context.docs.get(accountPath)??null,old=studentCredential(repository.store.value(accountDoc),raw.uid,raw.previousStudentNo);
   if(self&&accountDoc?.updateTime!==verifiedAccountUpdateTime)throw Error('현재 PIN이 변경되었습니다. 다시 로그인한 뒤 시도하세요.');
   if(!old.active||old.version>=2147483647)throw Error('변경할 수 없는 학생 로그인 정보입니다.');
   if(old.scheme===STUDENT_PIN_V2&&old.loginRevision!==before.loginRevision)throw Error('학생 로그인 정보가 일치하지 않습니다. 다시 불러오세요.');
   const next={uid:old.uid,studentNo:old.studentNo,active:true,scheme:STUDENT_PIN_V2,salt,verifier,loginRevision,authEmail:old.authEmail,version:old.version+1,updatedAt:context.now,...(old.createdAt!==undefined?{createdAt:old.createdAt}:{})};
   const vaultWrite=await prepareStudentPinVaultWrite(repository.classId,next,raw.newPin,pepper,context.now,context.docs.get(vaultPath)??null,self?'self-change':'teacher-change');
   const writes:Write[]=[{path:accountPath,value:next,previous:accountDoc},vaultWrite];
   const registryDoc=context.docs.get(registryPath)??null;
   if(registryDoc)writes.push({path:registryPath,value:{devices:[],updatedAt:context.now},previous:registryDoc});
   if(writes.length>context.writeCapacity)throw Error('학생 비밀번호를 저장할 공간이 부족합니다. 잠시 후 다시 시도하세요.');
   const additional=other.plan?await other.plan({...context,writeCapacity:context.writeCapacity-writes.length}):{writes:[]};
   return {writes:[...writes,...additional.writes]};
  }
 });
}

/** The authenticated student proves the current PIN; client supplied target identifiers are rejected. */
export async function changeOwnStudentPassword(repository:StateRepository,actor:string,raw:unknown,requestKey:string,pepper:string,verifyLegacy:(account:RecordData,pin:string)=>Promise<boolean>,now=Date.now(),other:ExecuteOptions={}){
 validateOwnStudentPasswordInput(raw);
 if(typeof requestKey!=='string'||!/^[-A-Za-z0-9_]{1,120}$/.test(requestKey))throw Error('요청 키를 확인하세요.');
 if(typeof pepper!=='string'||pepper.length<32)throw Error('학생 PIN 변경 서버 설정을 확인하세요.');
 const stateDoc=await repository.store.get(repository.statePath);
 if(!stateDoc)throw Error('학급이 설정되지 않았습니다.');
 const state=repository.store.value(stateDoc) as State,me=repository.authorizeMember(state,actor);
 if(me.role!=='student')throw Error('학생 계정으로 이용하세요.');
 if(me.deletedAt!==undefined)throw Error('활성 학생 계정으로 이용하세요.');
 const input={uid:actor,version:me.profileVersion??1,previousStudentNo:me.studentNo,newPin:raw.newPin};
 validateStudentPasswordInput(input);
 const path=`classes/${repository.classId}/pinAccounts/${await digest(repository.classId+':'+me.studentNo)}`;
 const accountDoc=await repository.store.get(path),account=studentCredential(repository.store.value(accountDoc),actor,me.studentNo);
 if(!account.active||account.scheme===STUDENT_PIN_V2&&account.loginRevision!==me.loginRevision)throw Error('학생 로그인 정보가 변경되었습니다. 다시 로그인하세요.');
 if(!accountDoc?.updateTime)throw Error('학생 로그인 정보를 다시 확인하세요.');
 const verified=account.scheme===STUDENT_PIN_V2?await verifyStudentPinV2(raw.currentPin,pepper,account,actor):await verifyLegacy(account,raw.currentPin);
 if(!verified)throw Error('현재 PIN이 일치하지 않습니다.');
 return rotateStudentPassword(repository,actor,input,requestKey,pepper,now,other,accountDoc.updateTime);
}
