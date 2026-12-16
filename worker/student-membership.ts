import type {RecordData} from '../src/domain';
import {commandInput,fields,record} from '../src/validation';
import {digest} from './credentials';
import {pushRegistryPath} from './push';
import type {StateRepository,ExecuteOptions,Write} from './state-repository';

/** Archive/restore the existing membership, login mapping and delivery registry in one commit. */
export async function changeStudentMembership(repository:StateRepository,actor:string,action:'memberDelete'|'memberRestore',raw:RecordData,key:string,now=Date.now(),other:ExecuteOptions={}){
 record(raw);fields(raw,['uid','version','previousStudentNo']);
 const p:RecordData={...raw,loginRevision:await digest(JSON.stringify(['student-membership-v1',repository.classId,actor,action,key,raw]))};
 commandInput(action,p,key);
 const accountPath=`classes/${repository.classId}/pinAccounts/${await digest(repository.classId+':'+p.previousStudentNo)}`;
 const registryPath=await pushRegistryPath(repository.classId,p.uid);
 return repository.execute(actor,action,p,key,now,{
  extraPaths:[...new Set([accountPath,registryPath,...(other.extraPaths||[])])],
  plan:async context=>{
   const target=context.after.members.find(member=>member.id===p.uid&&member.role==='student');
   if(!target||target.studentNo!==p.previousStudentNo||target.loginRevision!==p.loginRevision)throw Error('학생정보가 변경되었습니다. 다시 불러오세요.');
   const previous=context.docs.get(accountPath)??null,account=repository.store.value(previous);
   if(!account||account.uid!==p.uid||account.studentNo!==p.previousStudentNo||typeof account.active!=='boolean'||!['firebase-password-v1','pin-hmac-v2'].includes(account.scheme)||!Number.isSafeInteger(account.version)||account.version<1||account.version>=2147483647)throw Error('기존 학생 로그인 정보를 확인할 수 없습니다.');
   const writes:Write[]=[{path:accountPath,value:{...account,active:target.active,version:account.version+1,updatedAt:now,...(account.scheme==='pin-hmac-v2'?{loginRevision:p.loginRevision}:{})},previous}];
   const registry=context.docs.get(registryPath)??null;
   if(registry)writes.push({path:registryPath,value:{devices:[],updatedAt:now},previous:registry});
   if(writes.length>context.writeCapacity)throw Error('학생 상태를 저장할 공간이 부족합니다. 다시 시도해 주세요.');
   const additional=other.plan?await other.plan({...context,writeCapacity:context.writeCapacity-writes.length}):{writes:[]};
   return {writes:[...writes,...additional.writes]};
  }
 });
}
