import type {State} from './domain';

export const QUIZ_BATCH_MAX_ROWS=200;
export const QUIZ_BATCH_MAX_BYTES=512*1024;
/** Server-generated IDs add a small bounded envelope to the public content limit. */
export const QUIZ_BATCH_COMMAND_MAX_BYTES=QUIZ_BATCH_MAX_BYTES+QUIZ_BATCH_MAX_ROWS*80;
export type QuizBatchRow={date:string;question:string;options:[string,string,string,string];answer:number;explanation:string};
export type QuizBatchInput={rows:QuizBatchRow[]};
export type QuizBatchCommandRow=QuizBatchRow&{id:string};
export type QuizBatchCommand={rows:QuizBatchCommandRow[]};
export type QuizBatchStoredQuiz=QuizBatchCommandRow&{active:true;version:1;createdAt:number};
type BankRow={date:string;question:string;options:readonly string[];answer:number;explanation:string;row?:number};
const rowFields=['date','question','options','answer','explanation'] as const;
const plain=(value:unknown):value is Record<string,unknown>=>Boolean(value&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value)));
const bad=()=>Error('일괄 문제 입력 항목을 확인하세요.');
function validDate(value:unknown):value is string{
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
 const [year,month,day]=value.split('-').map(Number);
 return year>=2020&&year<=2100&&month>=1&&month<=12&&day>=1&&new Date(Date.UTC(year,month-1,day)).toISOString().slice(0,10)===value;
}
function todayDate(today:string){if(!validDate(today))throw Error('기준 날짜를 확인하세요.');}
function cleanText(value:unknown,label:string,maximum:number,required=true):string{
 if(typeof value!=='string')throw Error(`${label} 형식 또는 길이를 확인하세요.`);
 const result=value.trim().normalize('NFC');
 if(result.length>maximum||required&&!result||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(result))throw Error(`${label} 형식 또는 길이를 확인하세요.`);
 return result;
}
function cleanRow(value:unknown,today:string,internal:boolean):QuizBatchRow|QuizBatchCommandRow{
 if(!plain(value))throw bad();
 const allowed:readonly string[]=internal?[...rowFields,'id']:rowFields;
 if(Object.keys(value).length!==allowed.length||Object.keys(value).some(field=>!allowed.includes(field)))throw bad();
 const date=typeof value.date==='string'?value.date.trim():value.date;
 if(!validDate(date)||date<today)throw Error('출제 날짜는 오늘 이후의 YYYY-MM-DD로 입력하세요.');
 if(!Array.isArray(value.options)||value.options.length!==4)throw Error('문제 보기 4개를 입력하세요.');
 if(typeof value.answer!=='number'||!Number.isInteger(value.answer)||value.answer<1||value.answer>4)throw Error('정답은 보기 번호 1~4 중 하나로 입력하세요.');
 const row:QuizBatchRow={date,question:cleanText(value.question,'문제',2000),options:Array.from(value.options,option=>cleanText(option,'문제 보기',1000)) as QuizBatchRow['options'],answer:value.answer,explanation:cleanText(value.explanation,'해설',4000,false)};
 if(!internal)return row;
 if(typeof value.id!=='string'||!/^[a-f0-9]{64}$/.test(value.id))throw Error('서버에서 생성한 문제 ID를 확인하세요.');
 return {...row,id:value.id};
}
function rowsOf(raw:unknown,today:string,internal:false):QuizBatchInput;
function rowsOf(raw:unknown,today:string,internal:true):QuizBatchCommand;
function rowsOf(raw:unknown,today:string,internal:boolean):QuizBatchInput|QuizBatchCommand{
 todayDate(today);
 if(!plain(raw)||Object.keys(raw).length!==1||!Object.hasOwn(raw,'rows')||!Array.isArray(raw.rows)||raw.rows.length<1||raw.rows.length>QUIZ_BATCH_MAX_ROWS)throw Error('한 번에 1~200문제를 승인할 수 있습니다.');
 const rows=Array.from(raw.rows,value=>cleanRow(value,today,internal));
 const dates=new Set<string>(),ids=new Set<string>();
 for(const row of rows){
  if(dates.has(row.date))throw Error(`출제 날짜 ${row.date}가 중복되었습니다. 하루에 한 문제만 승인할 수 있습니다.`);dates.add(row.date);
  if('id'in row){if(ids.has(row.id))throw Error('서버 문제 ID가 중복되었습니다.');ids.add(row.id);}
 }
 // Check canonical content too: whitespace and reordered keys cannot change the accepted envelope.
 const publicRows=rows.map(({date,question,options,answer,explanation})=>({date,question,options,answer,explanation}));
 if(new TextEncoder().encode(JSON.stringify({rows:publicRows})).length>QUIZ_BATCH_MAX_BYTES)throw Error('일괄 문제 내용은 512KB 이하로 나누어 주세요.');
 if(internal&&new TextEncoder().encode(JSON.stringify({rows})).length>QUIZ_BATCH_COMMAND_MAX_BYTES)throw Error('일괄 문제 내용이 너무 큽니다.');
 return {rows} as QuizBatchInput|QuizBatchCommand;
}
export function normalizeQuizBatchInput(raw:unknown,today:string):QuizBatchInput{return rowsOf(raw,today,false);}
export function validateQuizBatchInput(raw:unknown,today:string):asserts raw is QuizBatchInput{rowsOf(raw,today,false);}
export function validateQuizBatchCommand(raw:unknown,today:string):asserts raw is QuizBatchCommand{rowsOf(raw,today,true);}

/** Return only new records. No state or input is changed until every row and conflict is checked. */
export function applyQuizBatch(state:Pick<State,'quizzes'|'attempts'>,raw:unknown,now=Date.now()):QuizBatchStoredQuiz[]{
 if(!Number.isSafeInteger(now)||now<0)throw Error('문제 승인 시간을 확인하세요.');
 const today=new Date(now+9*3600000).toISOString().slice(0,10),command=rowsOf(raw,today,true);
 const requested=new Set(command.rows.map(row=>row.date)),ids=new Set(command.rows.map(row=>row.id)),conflicts=new Set<string>();
 const targetQuizIds=new Map<string,string>();
 for(const quiz of state.quizzes){
  if(ids.has(quiz.id))throw Error('이미 존재하는 문제 ID입니다. 최신 목록을 다시 불러오세요.');
  if(requested.has(quiz.date)){
   if(quiz.active||quiz.submittedAt!==undefined)conflicts.add(quiz.date);
   if(typeof quiz.id==='string')targetQuizIds.set(quiz.id,quiz.date);
  }
 }
 for(const attempt of state.attempts){
  if(requested.has(attempt.date))conflicts.add(attempt.date);
  const date=targetQuizIds.get(attempt.quizId);if(date)conflicts.add(date);
 }
 if(conflicts.size){const dates=[...conflicts].sort(),shown=dates.slice(0,20).join(', ');throw Error(`이미 출제됐거나 제출 기록이 있는 날짜입니다: ${shown}${dates.length>20?` 외 ${dates.length-20}일`:''}. 전체 문제는 저장하지 않았습니다.`);}
 return command.rows.map(row=>({...row,options:[...row.options] as QuizBatchRow['options'],active:true,version:1,createdAt:now}));
}
function nextDate(date:string):string{
 const next=new Date(Date.parse(date+'T00:00:00.000Z')+86400000).toISOString().slice(0,10);
 if(!validDate(next))throw Error('배치할 출제 날짜가 지원 범위를 넘었습니다. 날짜를 확인하세요.');
 return next;
}
/** Explicit dates keep their place; blank dates take the next unreserved day from the chosen start. */
export function quizBatchSchedule(bankRows:readonly BankRow[],startDate:string,today:string):QuizBatchInput{
 todayDate(today);
 if(!Array.isArray(bankRows)||bankRows.length<1||bankRows.length>QUIZ_BATCH_MAX_ROWS)throw Error('한 번에 1~200문제를 승인할 수 있습니다.');
 const used=new Set<string>();
 for(const row of bankRows){
  if(!plain(row)||typeof row.date!=='string')throw bad();
  const date=row.date.trim();if(!date)continue;
  if(!validDate(date)||date<today)throw Error('파일의 출제 날짜는 오늘 이후의 YYYY-MM-DD로 입력하세요.');
  if(used.has(date))throw Error(`파일의 출제 날짜 ${date}가 중복되었습니다.`);used.add(date);
 }
 if(bankRows.some(row=>!row.date.trim())&&(!validDate(startDate)||startDate<today))throw Error('날짜 없는 문제의 시작일은 오늘 이후로 선택하세요.');
 let candidate=startDate;
 const rows=bankRows.map(row=>{
  let date=row.date.trim();
  if(!date){while(used.has(candidate))candidate=nextDate(candidate);date=candidate;used.add(date);}
  return {date,question:row.question,options:[...row.options],answer:row.answer,explanation:row.explanation};
 });
 return normalizeQuizBatchInput({rows},today);
}
