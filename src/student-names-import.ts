import type {RecordData} from './domain';

export const MAX_STUDENT_NAMES_BYTES=50*1024;
export const MAX_STUDENT_NAMES_ROWS=60;
export type StudentNameImport={uid:string;name:string;version:number;previousStudentNo:string};
type Row={line:number;cells:string[]};

function delimiter(source:string):'\t'|',' {
 source=source.replace(/^(?: *(?:\r\n|\r|\n))+/,'');
 let quoted=false;
 for(let index=0;index<source.length;index++){
  const char=source[index];
  if(char==='"'){
   if(quoted&&source[index+1]==='"'){index++;continue;}
   quoted=!quoted;
  }else if(!quoted&&char==='\t')return '\t';
  else if(!quoted&&(char==='\n'||char==='\r'))break;
 }
 return ',';
}

/** Strict two-column CSV/TSV reader. Plain blank lines may be skipped, empty cells may not. */
function rows(source:string):Row[]{
 const separator=delimiter(source),result:Row[]=[];
 let cells:string[]=[],cell='',quoted=false,closed=false,line=1,start=1,touched=false;
 const field=()=>{cells.push(cell);cell='';closed=false;};
 const row=()=>{
  field();if(touched||cells.length>1||cells[0].trim())result.push({line:start,cells});
  cells=[];touched=false;start=line+1;
 };
 for(let index=0;index<source.length;index++){
  const char=source[index];
  if(quoted){
   if(char==='"'){if(source[index+1]==='"'){cell+='"';index++;}else{quoted=false;closed=true;}}
   else if(char==='\r'||char==='\n'){if(char==='\r'&&source[index+1]==='\n')index++;cell+='\n';line++;}
   else cell+=char;
  }else if(char===separator){touched=true;field();}
  else if(char==='\r'||char==='\n'){if(char==='\r'&&source[index+1]==='\n')index++;row();line++;}
  else if(char==='"'){
   if(cell||closed)throw Error(`${line}행: 따옴표 형식을 확인하세요.`);
   touched=true;quoted=true;
  }else{
   if(closed)throw Error(`${line}행: 닫힌 따옴표 뒤에는 구분자나 줄바꿈만 올 수 있습니다.`);
   cell+=char;
  }
 }
 if(quoted)throw Error('닫히지 않은 따옴표가 있습니다. 학번과 이름 두 열만 다시 복사해 주세요.');
 if(cell||cells.length||closed||touched)row();
 return result;
}

/** Existing student names only: no account creation, number changes, or credential columns. */
export function parseStudentNames(source:string,members:readonly RecordData[]):StudentNameImport[]{
 if(typeof source!=='string'||new TextEncoder().encode(source).length>MAX_STUDENT_NAMES_BYTES)throw Error('명단은 50KB 이하로 나누어 붙여넣어 주세요.');
 const parsed=rows(source.replace(/^\uFEFF/,''));
 if(!parsed.length)throw Error('학번과 이름 두 열을 붙여넣어 주세요.');
 for(const row of parsed)if(row.cells.some(value=>/[\u0000-\u001f\u007f]/.test(value)))throw Error(`${row.line}행: 학번과 이름은 줄바꿈이나 제어문자 없이 한 줄로 입력하세요.`);
 const header=parsed[0].cells.map(value=>value.trim());
 if(header.length===2&&((header[0]==='학번'&&header[1]==='이름')||(header[0]==='studentNo'&&header[1]==='name')))parsed.shift();
 if(!parsed.length)throw Error('머리글 아래에 학생 명단을 넣어 주세요.');
 if(parsed.length>MAX_STUDENT_NAMES_ROWS)throw Error('한 번에 60명 이하로 붙여넣어 주세요.');
 const byNumber=new Map<string,RecordData[]>();
 for(const member of members){
  if(member.role!=='student'||Object.hasOwn(member,'deletedAt')||typeof member.studentNo!=='string')continue;
  const matched=byNumber.get(member.studentNo)||[];matched.push(member);byNumber.set(member.studentNo,matched);
 }
 const seen=new Set<string>(),result:StudentNameImport[]=[];
 for(const row of parsed){
  if(row.cells.length!==2)throw Error(`${row.line}행: 학번과 이름 두 열만 입력하세요. 비밀번호 열은 가져오지 않습니다.`);
  const number=row.cells[0].trim(),name=row.cells[1].trim().normalize('NFC');
  if(!/^\d{1,30}$/.test(number))throw Error(`${row.line}행: 학번은 앞자리 0을 포함한 숫자 텍스트로 입력하세요.`);
  if(!name||name.length>100||/[\u0000-\u001f\u007f]/.test(name))throw Error(`${row.line}행: 이름은 비어 있지 않은 100자 이하의 한 줄로 입력하세요.`);
  if(seen.has(number))throw Error(`${row.line}행: 같은 학번이 두 번 있습니다.`);seen.add(number);
  const matched=byNumber.get(number);
  if(!matched?.length)throw Error(`${row.line}행: 등록된 학생 학번이 아닙니다. 앞자리 0과 삭제 여부를 확인하세요.`);
  if(matched.length!==1)throw Error(`${row.line}행: 같은 학번의 학생이 여러 명이라 가져올 수 없습니다.`);
  const member=matched[0],version=member.profileVersion??1;
  if(typeof member.id!=='string'||!/^[-a-zA-Z0-9_]{1,300}$/.test(member.id)||!Number.isSafeInteger(version)||version<1||version>=2147483647)throw Error(`${row.line}행: 학생정보를 새로 불러온 뒤 다시 시도해 주세요.`);
  result.push({uid:member.id,name,version,previousStudentNo:number});
 }
 return result;
}
