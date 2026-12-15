export type StudentPasswordResetTarget={uid:string;version:number;previousStudentNo:string};
export type StudentPasswordResetInput={students:StudentPasswordResetTarget[]};
export const RESET_STUDENT_PIN='0000';

const plain=(value:unknown):value is Record<string,unknown>=>Boolean(value&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value)));
/** The target list is a complete roster snapshot, never a client-supplied replacement PIN. */
export function validateStudentPasswordResetInput(value:unknown):asserts value is StudentPasswordResetInput{
 if(!plain(value)||Object.keys(value).length!==1||!Object.hasOwn(value,'students')||!Array.isArray(value.students)||value.students.length<1||value.students.length>60)throw Error('초기화할 전체 학생 목록을 다시 불러오세요.');
 const uids=new Set<string>(),numbers=new Set<string>();
 for(const target of value.students){
  if(!plain(target)||Object.keys(target).length!==3||Object.keys(target).some(key=>!['uid','version','previousStudentNo'].includes(key))||typeof target.uid!=='string'||!/^[-A-Za-z0-9_]{1,300}$/.test(target.uid)||!Number.isSafeInteger(target.version)||Number(target.version)<1||Number(target.version)>2147483646||typeof target.previousStudentNo!=='string'||!/^\d{1,30}$/.test(target.previousStudentNo)||uids.has(target.uid)||numbers.has(target.previousStudentNo))throw Error('초기화할 학생정보가 올바르지 않습니다. 전체 목록을 다시 불러오세요.');
  uids.add(target.uid);numbers.add(target.previousStudentNo);
 }
}
export function canonicalStudentPasswordResetInput(raw:unknown):StudentPasswordResetInput{
 validateStudentPasswordResetInput(raw);
 return {students:raw.students.map(target=>({...target})).sort((a,b)=>a.uid<b.uid?-1:a.uid>b.uid?1:0)};
}
