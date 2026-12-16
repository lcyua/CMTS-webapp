import type {RecordData,State} from '../src/domain';
import {canonicalStudentPasswordResetInput,RESET_STUDENT_PIN,type StudentPasswordResetTarget} from '../src/student-password-reset';
import {digest} from './credentials';
import {studentCredential,STUDENT_PIN_V2} from './student-password';
import {prepareStudentPinVaultWrite,studentPinVaultPath} from './student-pin-vault';
import type {ExecuteOptions,StateRepository,Write} from './state-repository';

const hex=(value:ArrayBuffer)=>Array.from(new Uint8Array(value),byte=>byte.toString(16).padStart(2,'0')).join('');
const stale=()=>Error('전체 학생정보가 변경되었습니다. 최신 목록을 다시 불러온 뒤 초기화하세요.');
function currentRoster(state:State,targets:StudentPasswordResetTarget[]){
 const members=state.members.filter(member=>member.role==='student'&&member.deletedAt===undefined);
 if(members.length!==targets.length||new Set(members.map(member=>member.id)).size!==members.length)throw stale();
 for(const target of targets){const member=members.find(member=>member.id===target.uid);if(!member||member.studentNo!==target.previousStudentNo||(member.profileVersion??1)!==target.version||typeof member.active!=='boolean')throw stale();}
 return members;
}

/** One explicit teacher operation rotates every current student's site PIN to 0000 atomically. */
export async function resetAllStudentPasswords(repository:StateRepository,actor:string,raw:unknown,requestKey:string,pepper:string,now=Date.now(),other:ExecuteOptions={}){
 const input=canonicalStudentPasswordResetInput(raw);
 if(typeof requestKey!=='string'||!/^[-A-Za-z0-9_]{1,120}$/.test(requestKey))throw Error('요청 키를 확인하세요.');
 if(typeof pepper!=='string'||pepper.length<32||!Number.isSafeInteger(now)||now<0)throw Error('학생 비밀번호 초기화 서버 설정을 확인하세요.');
 // This check happens before any private credential paths are read. execute repeats authorization under CAS.
 const stateDoc=await repository.store.get(repository.statePath);if(!stateDoc)throw Error('학급이 설정되지 않았습니다.');
 const me=repository.authorizeMember(repository.store.value(stateDoc) as State,actor);if(me.role!=='teacher')throw Error('교사 권한이 필요합니다.');
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(pepper),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const sign=async(value:unknown)=>hex(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(JSON.stringify(value))));
 const prepared=await Promise.all(input.students.map(async target=>{
  const salt=(await sign(['student-password-reset-all-salt-v1',repository.classId,actor,target.uid,requestKey])).slice(0,32);
  const loginRevision=await sign(['student-password-reset-all-revision-v1',repository.classId,actor,target.uid,requestKey]);
  const verifier=await sign(['wooriban-pin-v2',target.uid,salt,RESET_STUDENT_PIN]);
  return {...target,salt,loginRevision,verifier,accountPath:`classes/${repository.classId}/pinAccounts/${await digest(repository.classId+':'+target.previousStudentNo)}`,registryPath:`classes/${repository.classId}/pushUsers/${await digest(target.uid)}`,vaultPath:await studentPinVaultPath(repository.classId,target.uid)};
 }));
 // Only opaque revisions and the selected roster snapshot enter command/audit/receipt data.
 const payload={students:prepared.map(({uid,version,previousStudentNo,loginRevision})=>({uid,version,previousStudentNo,loginRevision}))};
 return repository.execute(actor,'memberPasswordsReset',payload,requestKey,now,{
  extraPaths:[...new Set([...prepared.flatMap(target=>[target.accountPath,target.registryPath,target.vaultPath]),...(other.extraPaths||[])])],
  plan:async context=>{
   const before=currentRoster(context.before,input.students),afterMembers=context.after.members.filter(member=>member.role==='student'&&member.deletedAt===undefined);
   if(afterMembers.length!==before.length)throw stale();
   const writes:Write[]=[];
   for(const target of prepared){
    const previousMember=before.find(member=>member.id===target.uid)!,nextMember=afterMembers.find(member=>member.id===target.uid);
    if(!nextMember||nextMember.studentNo!==target.previousStudentNo||nextMember.profileVersion!==target.version+1||nextMember.loginRevision!==target.loginRevision||nextMember.active!==previousMember.active)throw stale();
    if(!context.docs.has(target.accountPath)||!context.docs.has(target.registryPath)||!context.docs.has(target.vaultPath))throw Error('전체 학생 로그인 정보의 원자적 조회를 확인할 수 없습니다.');
    const accountDoc=context.docs.get(target.accountPath)??null,old=studentCredential(repository.store.value(accountDoc),target.uid,target.previousStudentNo);
    if(old.version>=2147483647||old.scheme===STUDENT_PIN_V2&&old.loginRevision!==previousMember.loginRevision)throw Error('학생 로그인 정보가 변경되었습니다. 최신 목록을 다시 불러오세요.');
    // Inactive students stay inactive, including older membership toggles that did not update this mapping.
    const next:RecordData={uid:old.uid,studentNo:old.studentNo,active:previousMember.active,scheme:STUDENT_PIN_V2,salt:target.salt,verifier:target.verifier,loginRevision:target.loginRevision,authEmail:old.authEmail,version:old.version+1,updatedAt:context.now,...(old.createdAt!==undefined?{createdAt:old.createdAt}:{})};
    writes.push({path:target.accountPath,value:next,previous:accountDoc},await prepareStudentPinVaultWrite(repository.classId,next,RESET_STUDENT_PIN,pepper,context.now,context.docs.get(target.vaultPath)??null,'teacher-change'));
    const registryDoc=context.docs.get(target.registryPath)??null;if(registryDoc)writes.push({path:target.registryPath,value:{devices:[],updatedAt:context.now},previous:registryDoc});
   }
   if(writes.length>context.writeCapacity)throw Error('전체 비밀번호를 한 번에 저장할 공간이 부족합니다. 잠시 후 다시 시도하세요.');
   const additional=other.plan?await other.plan({...context,writeCapacity:context.writeCapacity-writes.length}):{writes:[]};
   return {writes:[...writes,...additional.writes]};
  }
 });
}
