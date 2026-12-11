import type {HistoryPage} from './history';
import {kstDate} from './domain';
import {matchesExam,type ExamFilters} from './exam-filters';
import {formatExamPeriods} from './exam-periods';
import {validateExamAttachment,validateExamPhoto,type PhotoUpload} from './exam-photo';
export type {ExamFilters} from './exam-filters';
type Row=Record<string,any>;
export type ExamPhotoLoader=(examId:string,expectedAttachmentId?:string)=>Promise<PhotoUpload>;
export const MAX_EXAM_EXPORT_PHOTO_BYTES=30*1024*1024;
export const EXAM_EXPORT_HEADERS=['순번','학번','이름','시험종목','시험일','인정교시','사진파일'] as const;

/** Export the selected result across server pages, refusing a silent partial workbook. */
export async function collectExamExport(load:(cursor?:string|null)=>Promise<HistoryPage>,filters:ExamFilters,maximum=5000){
 const result:Row[]=[],ids=new Set<string>(),cursors=new Set<string>();let cursor:string|null|undefined;
 do{
  const page=await load(cursor);
  for(const row of page.records){
   if(ids.has(row.id))continue;ids.add(row.id);
   if(ids.size>maximum)throw Error('내보내기 한도입니다. 기간별 운영 백업을 이용해 주세요.');
   if(matchesExam(row,filters))result.push(row);
  }
  cursor=page.nextCursor;
  if(cursor){if(cursors.has(cursor))throw Error('기록 조회가 반복되어 내보내기를 중단했습니다. 다시 시도해 주세요.');cursors.add(cursor);}
 }while(cursor);
 return result;
}

function photoPath(exam:Row,index:number):string {
 const number=/^\d{1,30}$/.test(String(exam.studentNo||''))?String(exam.studentNo):'student';
 const date=/^\d{4}-\d{2}-\d{2}$/.test(String(exam.date||''))?String(exam.date):'date';
 return `photos/${String(index+1).padStart(4,'0')}_${number}_${date}.jpg`;
}

/** Plain strings preserve leading zeros and keep user-controlled text out of formulas. */
export function buildExamWorkbookRows(exams:readonly Row[]):string[][] {
 return [[...EXAM_EXPORT_HEADERS],...exams.map((exam,index)=>[
  String(index+1),String(exam.studentNo||''),String(exam.name||''),String(exam.typeName||''),String(exam.date||''),formatExamPeriods(exam),exam.attachment?photoPath(exam,index):'미첨부'
 ])];
}

/** Photos travel with the workbook, never through a public or expiring URL. */
export async function buildExamExportBundle(exams:readonly Row[],loadPhoto?:ExamPhotoLoader):Promise<{name:string;mime:string;bytes:Uint8Array}> {
 const attached=exams.map((exam,index)=>({exam,index})).filter(({exam})=>!!exam.attachment);
 let totalBytes=0;
 for(const {exam} of attached){
  validateExamAttachment(exam.attachment);
  totalBytes+=exam.attachment.size;
  if(totalBytes>MAX_EXAM_EXPORT_PHOTO_BYTES)throw Error('첨부 사진이 30MB를 넘습니다. 학번이나 시험일로 나누어 내보내 주세요.');
 }
 if(attached.length&&!loadPhoto)throw Error('첨부 사진을 불러올 수 없어 내보내기를 중단했습니다. 다시 시도해 주세요.');
 const files:Record<string,Uint8Array>={};
 for(const {exam,index} of attached){
  const photo=await loadPhoto!(String(exam.id),exam.attachment.id);
  validateExamPhoto(photo);
  if(photo.size!==exam.attachment.size||photo.contentType!==exam.attachment.contentType)throw Error('신청 사진이 변경되었습니다. 새로고침한 뒤 다시 내보내 주세요.');
  files[photoPath(exam,index)]=Uint8Array.from(atob(photo.data),character=>character.charCodeAt(0));
 }
 const x=await import('xlsx'),sheet=x.utils.aoa_to_sheet(buildExamWorkbookRows(exams));
 Object.values(sheet).forEach((cell:any)=>{if(cell&&typeof cell==='object'&&'v'in cell){cell.t='s';delete cell.f;}});
 for(const {exam,index} of attached)sheet[`G${index+2}`].l={Target:photoPath(exam,index),Tooltip:'함께 저장한 수험표 사진 열기'};
 sheet['!cols']=[{wch:7},{wch:14},{wch:16},{wch:26},{wch:14},{wch:15},{wch:50}];
 sheet['!autofilter']={ref:`A1:G${exams.length+1}`};
 const workbook=x.utils.book_new();x.utils.book_append_sheet(workbook,sheet,'시험 신청');
 const bytes=new Uint8Array(x.write(workbook,{type:'array',bookType:'xlsx'}));
 const name='시험신청_'+kstDate();
 if(!attached.length)return {name:name+'.xlsx',mime:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',bytes};
 files['시험신청.xlsx']=bytes;
 const {zipSync}=await import('fflate');
 return {name:name+'.zip',mime:'application/zip',bytes:zipSync(files,{level:0})};
}

export async function writeExamWorkbook(exams:Row[],loadPhoto?:ExamPhotoLoader){
 const bundle=await buildExamExportBundle(exams,loadPhoto);
 const url=URL.createObjectURL(new Blob([new Uint8Array(bundle.bytes)],{type:bundle.mime})),link=document.createElement('a');
 try{link.href=url;link.download=bundle.name;document.body.append(link);link.click();}
 finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
}
