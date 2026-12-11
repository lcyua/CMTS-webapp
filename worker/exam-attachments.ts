import type {RecordData,State} from '../src/domain';
import {commandInput,id,record} from '../src/validation';
import {validateExamAttachment,validateExamPhoto,type ExamAttachment,type PhotoUpload} from '../src/exam-photo';
import {digest} from './credentials';
import {StateRepository,findStoredRecord,type ExecuteOptions,type Write} from './state-repository';
import {StudentSessionError} from './student-session';

const denied=()=>Error('사진을 확인할 권한이 없거나 파일이 없습니다.');
const path=(repository:StateRepository,attachmentId:string)=>`classes/${repository.classId}/examAttachments/${attachmentId}`;

/** Bytes and exam changes commit together; only the bounded descriptor enters receipts/history/audits. */
export async function submitExam(repository:StateRepository,uid:string,raw:RecordData,key:string,now=Date.now(),other:ExecuteOptions={}){
 record(raw);
 if(Object.hasOwn(raw,'attachment'))throw Error('수험표 사진은 파일 선택으로 첨부하세요.');
 const {photoUpload,...payload}=raw;
 if(photoUpload===undefined)return repository.execute(uid,'exam',payload,key,now,other);
 if(typeof key!=='string'||!/^[-a-zA-Z0-9_]{1,120}$/.test(key))throw Error('요청 키를 확인하세요.');
 validateExamPhoto(photoUpload);
 // Bind content and file metadata as well as the request key so altered retries cannot pass receipt equality.
 const attachment:ExamAttachment={id:await digest(JSON.stringify([uid,key,photoUpload])),name:photoUpload.name,contentType:photoUpload.contentType,size:photoUpload.size};
 const p={...payload,attachment};commandInput('exam',p,key);
 const uploadPath=path(repository,attachment.id);
 return repository.execute(uid,'exam',p,key,now,{
  extraPaths:[...new Set([uploadPath,...(other.extraPaths||[])])],
  plan:async context=>{
   const candidates=context.after.exams.filter(exam=>exam.uid===uid&&exam.attachment?.id===attachment.id);
   if(candidates.length!==1||payload.id&&candidates[0].id!==payload.id)throw Error('수험표 사진과 신청 정보를 확인하세요.');
   const exam=candidates[0],existing=context.before.exams.find(item=>item.id===exam.id);
   if(!context.docs.has(uploadPath))throw Error('수험표 사진의 원자적 저장을 확인하지 못했습니다.');
   const previous=context.docs.get(uploadPath)??null,oldUpload=repository.store.value(previous);
   if(oldUpload&&(oldUpload.uid!==uid||oldUpload.examId!==exam.id||JSON.stringify(oldUpload.photo)!==JSON.stringify(photoUpload)||oldUpload.deleted))throw Error('수험표 사진 저장 정보를 확인하세요.');
   const writes:Write[]=[{path:uploadPath,value:{uid,examId:exam.id,photo:photoUpload,createdAt:oldUpload?.createdAt??context.now},previous}];
   if(existing?.attachment&&existing.attachment.id!==attachment.id){
    validateExamAttachment(existing.attachment);
    const oldPath=path(repository,existing.attachment.id),oldDoc=await repository.store.get(oldPath),old=repository.store.value(oldDoc);
    if(old){
     if(old.uid!==uid||old.examId!==exam.id)throw Error('기존 수험표 사진 저장 정보를 확인하세요.');
     if(!old.deleted)writes.push({path:oldPath,value:{uid,examId:exam.id,deleted:true,replacedAt:context.now},previous:oldDoc});
    }
   }
   if(writes.length>context.writeCapacity)throw Error('수험표 사진을 저장할 공간이 부족합니다. 잠시 후 다시 시도하세요.');
   const additional=other.plan?await other.plan({...context,writeCapacity:context.writeCapacity-writes.length}):{writes:[]};
   return {writes:[...writes,...additional.writes]};
  }
 });
}

/** Never returns a public/download URL. Authorization is repeated for every byte read. */
export async function readExamPhoto(repository:StateRepository,uid:string,examId:string,expectedAttachmentId?:string):Promise<PhotoUpload>{
 try{id(examId);}catch{throw denied();}
 const document=await repository.store.get(repository.statePath);
 const state=repository.store.value(document) as (State&{_storage?:{generation?:string}})|null;
 if(!state)throw denied();
 let me:RecordData;
 try{me=repository.authorizeMember(state,uid);}catch(error){if(error instanceof StudentSessionError)throw error;throw denied();}
 const exam=state.exams.find(item=>item.id===examId)||(await findStoredRecord(repository.store,repository.classId,'exams',examId,state._storage?.generation))?.record;
 if(!exam||(me.role!=='teacher'&&exam.uid!==uid)||!exam.attachment)throw denied();
 try{validateExamAttachment(exam.attachment);}catch{throw denied();}
 const attachment=exam.attachment;
 if(expectedAttachmentId!==undefined&&expectedAttachmentId!==attachment.id)throw denied();
 const value=repository.store.value(await repository.store.get(path(repository,attachment.id)));
 if(!value||value.deleted||value.uid!==exam.uid||value.examId!==exam.id)throw denied();
 try{validateExamPhoto(value.photo);}catch{throw denied();}
 if(value.photo.name!==attachment.name||value.photo.size!==attachment.size||value.photo.contentType!==attachment.contentType)throw denied();
 return {...value.photo};
}
