import type {RecordData,State} from '../src/domain';
import {boolean,fields,id,record,strings} from '../src/validation';
import {digest} from './credentials';
import {studentCredential,STUDENT_PIN_V2} from './student-password';
import {pushRegistryPath} from './push';
import type {ExecuteOptions,StateRepository,Write} from './state-repository';

/** Keep the existing student account and site session in sync with explicit teacher activation. */
export async function changeStudentAccess(repository:StateRepository,actor:string,raw:unknown,requestKey:string,now=Date.now(),other:ExecuteOptions={}){
 record(raw);fields(raw,['uid','active','delegations']);id(raw.uid,'학생');boolean(raw.active,'학생 활성 상태');
 const delegations=strings(raw.delegations??[],'편집 권한',2,value=>['seat','cleaning'].includes(value));
 if(typeof requestKey!=='string'||!/^[-A-Za-z0-9_]{1,120}$/.test(requestKey)||!Number.isSafeInteger(now)||now<0)throw Error('학생 상태 변경 요청을 확인하세요.');
 const stateDoc=await repository.store.get(repository.statePath);if(!stateDoc)throw Error('학급이 설정되지 않았습니다.');
 const state=repository.store.value(stateDoc) as State,me=repository.authorizeMember(state,actor);if(me.role!=='teacher')throw Error('교사 권한이 필요합니다.');
 const snapshot=state.members.find(member=>member.id===raw.uid&&member.role==='student');
 if(!snapshot||snapshot.deletedAt!==undefined||typeof snapshot.active!=='boolean'||typeof snapshot.studentNo!=='string'||!/^\d{1,30}$/.test(snapshot.studentNo))throw Error('학생정보를 다시 불러온 뒤 상태를 변경하세요.');
 const loginRevision=await digest(JSON.stringify(['student-access-v1',repository.classId,actor,raw.uid,requestKey]));
 const payload={uid:raw.uid,active:raw.active,delegations:[...delegations],loginRevision};
 const changingActive=snapshot.active!==payload.active;
 const accountPath=`classes/${repository.classId}/pinAccounts/${await digest(repository.classId+':'+snapshot.studentNo)}`,registryPath=await pushRegistryPath(repository.classId,raw.uid);
 return repository.execute(actor,'memberAccess',payload,requestKey,now,{
  extraPaths:[...new Set([...(changingActive?[accountPath,registryPath]:[]),...(other.extraPaths||[])])],
  plan:async context=>{
   const before=context.before.members.find(member=>member.id===raw.uid&&member.role==='student'),after=context.after.members.find(member=>member.id===raw.uid&&member.role==='student');
   if(!before||!after||before.deletedAt!==undefined||after.deletedAt!==undefined||before.studentNo!==snapshot.studentNo||after.studentNo!==snapshot.studentNo||typeof before.active!=='boolean'||before.active!==snapshot.active||after.active!==payload.active)throw Error('학생 활성 상태나 학번이 변경되었습니다. 최신 정보를 다시 불러오세요.');
   const writes:Write[]=[];
   if(before.active!==after.active){
    if(after.profileVersion!==(before.profileVersion??1)+1||after.loginRevision!==loginRevision||!context.docs.has(accountPath)||!context.docs.has(registryPath))throw Error('학생 로그인 상태의 원자적 변경을 확인할 수 없습니다.');
    const accountDoc=context.docs.get(accountPath)??null,account=studentCredential(repository.store.value(accountDoc),raw.uid,snapshot.studentNo);
    if(account.version>=2147483647||account.scheme===STUDENT_PIN_V2&&account.loginRevision!==before.loginRevision)throw Error('학생 로그인 정보가 변경되었습니다. 최신 목록을 다시 불러오세요.');
    writes.push({path:accountPath,value:{...account,active:after.active,version:account.version+1,updatedAt:context.now,...(account.scheme===STUDENT_PIN_V2?{loginRevision}:{})},previous:accountDoc});
    const registryDoc=context.docs.get(registryPath)??null;if(registryDoc)writes.push({path:registryPath,value:{devices:[],updatedAt:context.now},previous:registryDoc});
   }
   if(writes.length>context.writeCapacity)throw Error('학생 상태를 저장할 공간이 부족합니다. 잠시 후 다시 시도하세요.');
   const additional=other.plan?await other.plan({...context,writeCapacity:context.writeCapacity-writes.length}):{writes:[]};
   return {writes:[...writes,...additional.writes]};
  }
 });
}
