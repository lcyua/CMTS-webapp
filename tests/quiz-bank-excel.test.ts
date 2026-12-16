import test from 'node:test';import assert from 'node:assert/strict';
import XLSX from 'xlsx';import {strToU8,zipSync,unzipSync} from 'fflate';
import {parseQuizBankFile,createQuizBankWorkbookTemplate,type QuizBankFileLike} from '../src/quiz-bank-excel';
import {QUIZ_BANK_MAX_BYTES} from '../src/quiz-bank';

const headers=['날짜','문제','보기1','보기2','보기3','보기4','정답','해설'];
const question=(date:unknown='',text='합성 문제')=>[date,text,'하나','둘','셋','넷',2,'합성 해설'];
function file(data:Uint8Array,name='synthetic.xlsx'):QuizBankFileLike{return {name,size:data.length,arrayBuffer:async()=>new Uint8Array(data).buffer,text:async()=>new TextDecoder().decode(data)};}
function workbook(rows:unknown[][],edit?:(book:XLSX.WorkBook,sheet:XLSX.WorkSheet)=>void):Uint8Array{const book=XLSX.utils.book_new(),sheet=XLSX.utils.aoa_to_sheet(rows);XLSX.utils.book_append_sheet(book,sheet,'문제');edit?.(book,sheet);return new Uint8Array(XLSX.write(book,{type:'array',bookType:'xlsx',compression:true}));}

test('Excel template is a real workbook and local parsing preserves blank date, options and numeric answer',async()=>{
 const bytes=await createQuizBankWorkbookTemplate(),result=await parseQuizBankFile(file(bytes));assert.equal(result.total,1);assert.equal(result.issues.length,0);assert.equal(result.rows[0].date,'');assert.equal(result.rows[0].answer,2);assert.equal(result.rows[0].options.length,4);assert.equal(result.rows[0].row,2);
});
test('Excel date cells and numeric serial dates normalize across the1900 and1904 calendars',async()=>{
 const serial=Number(XLSX.SSF.parse_date_code(46447)?.y)===2027?46447:46447;
 const normal=workbook([headers,question(46447),question(new Date('2027-03-01T00:00:00Z'))],(_book,sheet)=>{sheet.A2.z='yyyy-mm-dd';});
 const result=await parseQuizBankFile(file(normal));assert.equal(result.issues.length,0);assert.equal(result.rows[0].date,'2027-03-01');assert.equal(result.rows[1].date,'2027-03-01');
 const alternate=workbook([headers,question(44985)],book=>{book.Workbook={WBProps:{date1904:true}};});
 const other=await parseQuizBankFile(file(alternate));assert.equal(other.rows[0].date,'2027-03-01');
 assert.equal(serial,46447);
});
test('Excel header aliases reorder columns and physical blank rows retain source row locations',async()=>{
 const rows=[[],['question','answer','option4','option3','option2','option1','explanation','date'],['문제, 쉼표\n줄바꿈',4,'라','다','나','가','','2027-03-01'],[],['두번째',2,'라','다','나','가','','']];
 const result=await parseQuizBankFile(file(workbook(rows)));assert.equal(result.total,2);assert.deepEqual(result.rows.map(row=>row.row),[3,5]);assert.deepEqual(result.rows[0].options,['가','나','다','라']);assert.equal(result.rows[0].question,'문제, 쉼표\n줄바꿈');
 for(const field of ['id','active','constructor','date']){const invalid=[...headers];invalid[6]=field;await assert.rejects(parseQuizBankFile(file(workbook([invalid,question()]))),/머리글|xlsx/);}
});
test('Formula and error cells are reported per row without evaluating or echoing private contents',async()=>{
 const bytes=workbook([headers,question('','비공개 정상 문제'),question('','비공개 수식 문제'),question('','비공개 오류 문제'),question('2027-02-30','비공개 날짜 문제'),[...question('','비공개 추가열 문제'),'extra']],(_book,sheet)=>{sheet.G3={t:'n',v:2,f:'1+1'};sheet.C4={t:'e',v:42};});
 const result=await parseQuizBankFile(file(bytes));assert.equal(result.total,5);assert.equal(result.rows.length,1);assert.deepEqual(result.issues.map(issue=>issue.row),[3,4,5,6]);assert.match(result.issues[0].message,/수식/);assert.doesNotMatch(JSON.stringify(result.issues),/비공개|1\+1/);
 const formulaHeader=workbook([headers,question()],(_book,sheet)=>{sheet.A1={t:'s',v:'날짜',f:'"날짜"'};});await assert.rejects(parseQuizBankFile(file(formulaHeader)),/머리글|수식/);
});
test('200 Excel rows are accepted, while201 including hidden rows are rejected without partial results',async()=>{
 const rows=[headers,...Array.from({length:200},(_,i)=>question('',String(i)))];const result=await parseQuizBankFile(file(workbook(rows)));assert.equal(result.rows.length,200);assert.equal(result.total,200);
 rows.push(question());const hidden=workbook(rows,(_book,sheet)=>{sheet['!rows']=Array.from({length:202},(_,i)=>i===201?{hidden:true}:{});});await assert.rejects(parseQuizBankFile(file(hidden)),/200/);
});
test('Sparse extreme worksheet dimensions, extra metadata columns and malformed files are bounded',async()=>{
 const hugeRange=workbook([headers,question()],(_book,sheet)=>{sheet['!ref']='A1:H1048576';});await assert.rejects(parseQuizBankFile(file(hugeRange)),/범위/);
 await assert.rejects(parseQuizBankFile(file(new Uint8Array([1,2,3,4]))),/xlsx/);
 await assert.rejects(parseQuizBankFile(file(strToU8('<table><tr><td>question</td></tr></table>'))),/xlsx/);
 await assert.rejects(parseQuizBankFile({...file(new Uint8Array()),size:QUIZ_BANK_MAX_BYTES+1}),/1MB/);
 await assert.rejects(parseQuizBankFile({name:'synthetic.xlsx',size:1,arrayBuffer:async()=>new Uint8Array(QUIZ_BANK_MAX_BYTES+1).buffer}),/1MB/);
 await assert.rejects(parseQuizBankFile(file(workbook([headers,question()]),'macro.xlsm')),/xlsx|csv/i);
});
test('Compressed workbook entries cannot exceed per-file, total or entry-count memory bounds',async()=>{
 const basic={'[Content_Types].xml':strToU8('<Types/>'),'xl/workbook.xml':strToU8('<workbook/>')};
 await assert.rejects(parseQuizBankFile(file(zipSync({...basic,'xl/worksheets/sheet1.xml':new Uint8Array(4*1024*1024+1)},{level:9}))),/너무 큽니다/);
 await assert.rejects(parseQuizBankFile(file(zipSync({...basic,a:new Uint8Array(3*1024*1024),b:new Uint8Array(3*1024*1024),c:new Uint8Array(3*1024*1024)},{level:9}))),/8MB/);
 const many={...basic,...Object.fromEntries(Array.from({length:99},(_,i)=>['empty'+i,new Uint8Array()]))};await assert.rejects(parseQuizBankFile(file(zipSync(many))),/내부 항목/);
 const macro=zipSync({...basic,'xl/vbaProject.bin':new Uint8Array([1])});await assert.rejects(parseQuizBankFile(file(macro)),/매크로/);
 const entries=unzipSync(workbook([headers,question()]));entries['xl/../bad.xml']=strToU8('invalid');await assert.rejects(parseQuizBankFile(file(zipSync(entries))),/구조/);
});
test('CSV remains compatible and file readers do not accept disguised binary or unsupported extensions',async()=>{
 const source=headers.join(',')+'\n'+question('2027-03-01').join(',');const result=await parseQuizBankFile(file(strToU8(source),'bank.CSV'));assert.equal(result.rows.length,1);assert.equal(result.rows[0].date,'2027-03-01');
 await assert.rejects(parseQuizBankFile(file(strToU8(source),'bank.txt')),/xlsx|csv/i);
 const tooBig='x'.repeat(QUIZ_BANK_MAX_BYTES+1);await assert.rejects(parseQuizBankFile({name:'bank.csv',size:1,text:async()=>tooBig}),/1MB/);
});
