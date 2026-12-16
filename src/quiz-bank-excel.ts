import {unzipSync,zipSync} from 'fflate';
import type {CellObject,WorkSheet} from 'xlsx';
import {parseQuizBankCsv,QUIZ_BANK_MAX_BYTES,QUIZ_BANK_MAX_ROWS,QUIZ_BANK_TEMPLATE,type QuizBankResult} from './quiz-bank';

export type QuizBankFileLike={name:string;size:number;arrayBuffer?:()=>Promise<ArrayBuffer>;text?:()=>Promise<string>};
const MAX_ENTRY_BYTES=4*1024*1024,MAX_WORKBOOK_BYTES=8*1024*1024,MAX_ZIP_ENTRIES=100;
// A sparse/format-only workbook must not make us scan Excel's million-row grid.
const MAX_PHYSICAL_ROWS=10000,MAX_PHYSICAL_COLUMNS=32;
class WorkbookInputError extends Error{}
function reject(message:string):never{throw new WorkbookInputError(message);}
const quote=(value:string)=>'"'+value.replace(/"/g,'""')+'"';
const csvLine=(values:string[])=>values.map(quote).join(',');
const material=(cell:CellObject|undefined)=>Boolean(cell&&(cell.f!==undefined||cell.F!==undefined||cell.t==='e'||cell.v!==undefined&&String(cell.v).trim()!==''));

/** Repackage only bounded entries before SheetJS sees compressed workbook data. */
function boundedWorkbook(bytes:Uint8Array):Uint8Array{
 if(bytes.length<4||bytes[0]!==0x50||bytes[1]!==0x4b||bytes[2]!==3||bytes[3]!==4)reject('Excel 파일은 .xlsx 형식으로 저장해 주세요.');
 let count=0,total=0;const seen=new Set<string>();
 const entries=unzipSync(bytes,{filter:entry=>{
  if(++count>MAX_ZIP_ENTRIES)reject('Excel 파일의 내부 항목이 너무 많습니다. 문제 시트만 새 파일로 저장해 주세요.');
  if(!entry.name||/[\u0000-\u001f]/.test(entry.name)||entry.name.startsWith('/')||entry.name.includes('\\')||entry.name.split('/').includes('..')||seen.has(entry.name))reject('Excel 파일 구조를 확인해 주세요.');
  seen.add(entry.name);
  if(!Number.isSafeInteger(entry.originalSize)||entry.originalSize<0||entry.originalSize>MAX_ENTRY_BYTES||!Number.isSafeInteger(entry.size)||entry.size<0||entry.size>bytes.length)reject('Excel 내부 파일이 너무 큽니다. 문제 시트만 새 파일로 저장해 주세요.');
  total+=entry.originalSize;if(total>MAX_WORKBOOK_BYTES)reject('Excel 압축 해제 크기는 8MB 이하여야 합니다. 문제 시트만 새 파일로 저장해 주세요.');
  if(entry.compression!==0&&entry.compression!==8)reject('지원하지 않는 Excel 압축 형식입니다. .xlsx로 다시 저장해 주세요.');
  if(/vbaProject\.bin$/i.test(entry.name))reject('매크로가 없는 .xlsx 파일로 저장해 주세요.');
  return true;
 }});
 if(!entries['[Content_Types].xml']||!entries['xl/workbook.xml'])reject('Excel 파일은 .xlsx 통합 문서여야 합니다.');
 const contentTypes=new TextDecoder().decode(entries['[Content_Types].xml']);
 if(/<(?:[A-Za-z0-9_]+:)?Override\b[^>]*\bContentType\s*=\s*["'][^"']*(?:macroEnabled|vbaProject)[^"']*["']/i.test(contentTypes))reject('매크로가 없는 .xlsx 파일로 저장해 주세요.');
 // A false ZIP size cannot be amplified by a second decompressor: fflate's bounded
 // output is packaged as stored entries with the lengths of the actual byte arrays.
 let actual=0;for(const value of Object.values(entries)){actual+=value.length;if(value.length>MAX_ENTRY_BYTES||actual>MAX_WORKBOOK_BYTES)reject('Excel 압축 해제 크기를 확인해 주세요.');}
 return zipSync(entries,{level:0});
}

function plainCell(cell:CellObject|undefined):string{
 if(!cell||cell.v===undefined)return '';
 if(cell.t==='e')reject('Excel 셀 오류가 있습니다. 값으로 수정해 주세요.');
 if(cell.v instanceof Date){if(!Number.isFinite(cell.v.getTime()))reject('날짜 셀을 확인해 주세요.');return cell.v.toISOString().slice(0,10);}
 return String(cell.v).trim();
}
function dateCell(cell:CellObject|undefined,date1904:boolean,parseDate:(value:number,options:{date1904:boolean})=>{y:number;m:number;d:number}|null):string{
 if(!cell||cell.v===undefined||String(cell.v).trim()==='')return '';
 if(cell.t==='e')reject('날짜 셀 오류가 있습니다. 값으로 수정해 주세요.');
 if(typeof cell.v==='number'){
  if(!Number.isFinite(cell.v))reject('날짜 셀을 확인해 주세요.');
  const value=parseDate(cell.v,{date1904});
  if(!value)reject('날짜 셀은 YYYY-MM-DD 형식으로 입력해 주세요.');
  return String(value.y).padStart(4,'0')+'-'+String(value.m).padStart(2,'0')+'-'+String(value.d).padStart(2,'0');
 }
 return plainCell(cell);
}

async function parseExcel(bytes:Uint8Array):Promise<QuizBankResult>{
 try{
  const safe=boundedWorkbook(bytes),module=await import('xlsx'),XLSX=module.default??module;
  const book=XLSX.read(safe,{type:'array',cellDates:false,cellFormula:true,cellHTML:false,cellStyles:false,sheetStubs:false,sheetRows:MAX_PHYSICAL_ROWS+2,sheets:0,bookVBA:false});
  const sheet:WorkSheet|undefined=book.Sheets[book.SheetNames[0]];
  if(!sheet)reject('첫 번째 시트에 머리글과 문제를 넣어 주세요.');
  const ref=sheet['!fullref']||sheet['!ref'];
  if(ref){const range=XLSX.utils.decode_range(ref);if(range.e.r>=MAX_PHYSICAL_ROWS||range.e.c>=MAX_PHYSICAL_COLUMNS)reject('Excel 사용 범위가 너무 큽니다. 첫 시트의 문제 표만 새 파일로 저장해 주세요.');}
  const rows=new Map<number,Map<number,CellObject>>();
  for(const address of Object.keys(sheet)){
   if(address.startsWith('!'))continue;
   const cell=sheet[address] as CellObject;if(!material(cell))continue;
   const at=XLSX.utils.decode_cell(address);
   if(at.r>=MAX_PHYSICAL_ROWS||at.c>=MAX_PHYSICAL_COLUMNS)reject('Excel 사용 범위를 확인해 주세요.');
   const row=rows.get(at.r)??new Map<number,CellObject>();row.set(at.c,cell);rows.set(at.r,row);
   if(rows.size>QUIZ_BANK_MAX_ROWS+1)reject('Excel 문제은행은 한 번에 200문제 이하로 나누어 주세요. 숨긴 행도 포함됩니다.');
  }
  const ordered=[...rows].sort(([a],[b])=>a-b),header=ordered.shift();
  if(!header)reject('첫 번째 시트에 머리글과 문제를 넣어 주세요.');
  if([...header[1].values()].some(cell=>cell.f!==undefined||cell.F!==undefined))reject('머리글은 수식이 아닌 텍스트로 입력해 주세요.');
  const lastColumn=Math.max(...header[1].keys()),head=Array.from({length:lastColumn+1},(_,index)=>plainCell(header[1].get(index))),headerCsv=csvLine(head);
  // Reuse the same exact eight-column/alias allowlist as the existing CSV path.
  parseQuizBankCsv(headerCsv+'\n'+csvLine(Array(8).fill('검증')));
  if(!ordered.length)reject('Excel 파일에 불러올 문제가 없습니다.');
  const dateColumn=head.findIndex(value=>['날짜','문제날짜','date'].includes(value.replace(/\s/g,'').toLowerCase()));
  const result:QuizBankResult={rows:[],issues:[],total:ordered.length};
  const date1904=Boolean(book.Workbook?.WBProps?.date1904);
  for(const [index,cells] of ordered){
   try{
    if([...cells.values()].some(cell=>cell.f!==undefined||cell.F!==undefined))reject('수식 셀은 불러오지 않습니다. 계산 결과를 값으로 붙여넣어 주세요.');
    const length=Math.max(8,Math.max(...cells.keys())+1),values=Array.from({length},(_,column)=>column===dateColumn?dateCell(cells.get(column),date1904,XLSX.SSF.parse_date_code):plainCell(cells.get(column)));
    const parsed=parseQuizBankCsv(headerCsv+'\n'+csvLine(values));
    if(parsed.issues.length){result.issues.push({row:index+1,message:parsed.issues[0].message});continue;}
    if(parsed.rows.length!==1)reject('문제 행을 확인해 주세요.');
    result.rows.push({...parsed.rows[0],row:index+1});
   }catch(cause){result.issues.push({row:index+1,message:cause instanceof WorkbookInputError?cause.message:'Excel 문제 행의 값과 형식을 확인해 주세요.'});}
  }
  return result;
 }catch(cause){if(cause instanceof WorkbookInputError)throw cause;throw new Error('Excel 파일을 읽지 못했습니다. 머리글 8개와 .xlsx 형식을 확인한 뒤 다시 저장해 주세요.');}
}

/** File selection/preview stays local; this parser never writes or publishes quizzes. */
export async function parseQuizBankFile(file:QuizBankFileLike):Promise<QuizBankResult>{
 if(!file||typeof file.name!=='string'||!Number.isSafeInteger(file.size)||file.size<0||file.size>QUIZ_BANK_MAX_BYTES)throw Error('문제은행 파일은 1MB 이하로 나누어 주세요.');
 if(/\.csv$/i.test(file.name)){
  try{const value=file.text?await file.text():file.arrayBuffer?new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()):null;if(value===null)throw Error();return parseQuizBankCsv(value);}catch(cause){if(cause instanceof Error&&/CSV|문제|머리글|따옴표/.test(cause.message))throw cause;throw Error('CSV UTF-8 파일을 읽지 못했습니다. 파일을 다시 저장해 주세요.');}
 }
 if(!/\.xlsx$/i.test(file.name))throw Error('Excel(.xlsx) 또는 CSV UTF-8(.csv) 파일을 선택해 주세요.');
 if(!file.arrayBuffer)throw Error('Excel 파일을 읽지 못했습니다. 파일을 다시 선택해 주세요.');
 let bytes:Uint8Array;try{bytes=new Uint8Array(await file.arrayBuffer());}catch{throw Error('Excel 파일을 읽지 못했습니다. 파일을 다시 선택해 주세요.');}
 if(bytes.length>QUIZ_BANK_MAX_BYTES)throw Error('문제은행 파일은 1MB 이하로 나누어 주세요.');
 return parseExcel(bytes);
}

export async function createQuizBankWorkbookTemplate():Promise<Uint8Array>{
 const module=await import('xlsx'),XLSX=module.default??module,example=parseQuizBankCsv(QUIZ_BANK_TEMPLATE).rows[0];
 const sheet=XLSX.utils.aoa_to_sheet([['날짜','문제','보기1','보기2','보기3','보기4','정답','해설'],['',example.question,...example.options,example.answer,example.explanation]]);
 sheet['!cols']=[{wch:12},{wch:48},...Array.from({length:4},()=>({wch:22})),{wch:8},{wch:48}];
 const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,sheet,'일일문제');
 return new Uint8Array(XLSX.write(book,{type:'array',bookType:'xlsx',compression:true}));
}
