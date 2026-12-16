import test from 'node:test';
import assert from 'node:assert/strict';
import {buildExamExportBundle,buildExamWorkbookRows,collectExamExport,EXAM_EXPORT_HEADERS,MAX_EXAM_EXPORT_PHOTO_BYTES} from '../src/exam-export';
import type {PhotoUpload} from '../src/exam-photo';
import {MAX_EXAM_PHOTO_BYTES} from '../src/exam-photo';
const row=(id:string,status='approved')=>({id,studentNo:'00101',name:'합성 학생',date:'2027-03-01',typeId:'itq',status});
test('exam export filters every history page and deduplicates records across pages',async()=>{
 const calls:(string|null|undefined)[]=[];
 const result=await collectExamExport(async cursor=>{calls.push(cursor);return !cursor?{records:[row('one'),row('two','pending')],nextCursor:'second'}:{records:[row('one'),row('three')],nextCursor:null};},{studentUid:'',studentNo:'00101',status:'approved',date:'2027-03-01',typeId:'itq'});
 assert.deepEqual(result.map(item=>item.id),['one','three']);assert.deepEqual(calls,[undefined,'second']);
});
test('exam export refuses repeated cursors and over-limit partial results',async()=>{
 const filters={studentUid:'',studentNo:'',status:'',date:'',typeId:''};
 await assert.rejects(collectExamExport(async()=>({records:[row('one')],nextCursor:'again'}),filters),/반복/);
 await assert.rejects(collectExamExport(async()=>({records:[row('one'),row('two')],nextCursor:null}),filters,1),/한도/);
});

// Synthetic marker-valid JPEG bytes; no personal image data enters this fixture.
const jpeg=Uint8Array.from([0xff,0xd8,0xff,0xc0,0,11,8,0,1,0,1,1,1,0x11,0,0xff,0xda,0,8,1,1,0,0,0x3f,0,0,0xff,0xd9]);
const photo:PhotoUpload={name:'synthetic.jpg',contentType:'image/jpeg',data:Buffer.from(jpeg).toString('base64'),size:jpeg.length};
const attachment={id:'a'.repeat(64),name:photo.name,contentType:photo.contentType,size:photo.size};
const application=(extra:Record<string,any>={})=>({...row('exam-one'),typeName:'전기기능사',periodStart:2,periodEnd:4,...extra});

test('workbook has the requested seven columns and preserves numbers, periods and legacy blanks',()=>{
 const rows=buildExamWorkbookRows([application({name:'=1+1',attachment}),application({id:'exam-two',periodStart:7,periodEnd:7}),application({id:'legacy',periodStart:undefined,periodEnd:undefined})]);
 assert.deepEqual(rows[0],['순번','학번','이름','시험종목','시험일','인정교시','사진파일']);
 assert.deepEqual(rows[0],[...EXAM_EXPORT_HEADERS]);
 assert.deepEqual(rows[1],['1','00101','=1+1','전기기능사','2027-03-01','2~4교시','photos/0001_00101_2027-03-01.jpg']);
 assert.equal(rows[2][5],'7교시');assert.equal(rows[2][6],'미첨부');assert.equal(rows[3][5],'미기록');
 assert.ok(rows.every(cells=>cells.length===7));
});

test('photo-free export is a real XLSX with literal text and no hidden formula or hyperlink',async()=>{
 const bundle=await buildExamExportBundle([application({name:'=HYPERLINK("https://example.test")',typeName:'+SUM(1,2)'})]);
 assert.match(bundle.name,/\.xlsx$/);assert.match(bundle.mime,/spreadsheetml/);
 const x=await import('xlsx'),workbook=x.read(bundle.bytes,{type:'array'}),sheet=workbook.Sheets['시험 신청'];
 assert.equal(sheet.B2.v,'00101');assert.equal(sheet.B2.t,'s');assert.equal(sheet.C2.v,'=HYPERLINK("https://example.test")');
 assert.equal(sheet.C2.f,undefined);assert.equal(sheet.C2.l,undefined);assert.equal(sheet.D2.f,undefined);
 assert.deepEqual(x.utils.sheet_to_json(sheet,{header:1}),buildExamWorkbookRows([application({name:'=HYPERLINK("https://example.test")',typeName:'+SUM(1,2)'})]));
 assert.deepEqual(workbook.SheetNames,['시험 신청']);
});

test('photo export contains a workbook and exact JPEG bytes with only safe relative photo links',async()=>{
 const calls:string[]=[];const exams=[application({attachment}),application({id:'exam-two',studentNo:'00202'})];
 const bundle=await buildExamExportBundle(exams,async id=>{calls.push(id);return photo;});
 assert.match(bundle.name,/\.zip$/);assert.equal(bundle.mime,'application/zip');assert.deepEqual(calls,['exam-one']);
 const {unzipSync}=await import('fflate'),files=unzipSync(bundle.bytes),path='photos/0001_00101_2027-03-01.jpg';
 assert.deepEqual(Object.keys(files).sort(),[path,'시험신청.xlsx'].sort());assert.deepEqual(files[path],jpeg);
 const x=await import('xlsx'),sheet=x.read(files['시험신청.xlsx'],{type:'array'}).Sheets['시험 신청'];
 assert.equal(sheet.G2.v,path);assert.equal(sheet.G2.l?.Target,path);assert.equal(sheet.G3.v,'미첨부');assert.equal(sheet.G3.l,undefined);
 assert.ok(Object.keys(files).every(name=>!name.includes('..')&&!name.startsWith('/')&&!name.includes('://')));
});

test('attachment failures stop the complete export rather than producing an incomplete workbook',async()=>{
 const exams=[application({attachment})];
 await assert.rejects(buildExamExportBundle(exams),/불러올 수 없어/);
 await assert.rejects(buildExamExportBundle(exams,async()=>{throw Error('권한 없음');}),/권한 없음/);
 await assert.rejects(buildExamExportBundle(exams,async()=>({...photo,size:photo.size+1})),/크기/);
 await assert.rejects(buildExamExportBundle([application({attachment:{...attachment,name:'../../secret.jpg'}})],async()=>photo),/이름/);
 await assert.rejects(buildExamExportBundle([application({attachment:{...attachment,size:photo.size+1}})],async()=>photo),/변경/);
});

test('metadata total limit rejects large photo bundles before loading any private image',async()=>{
 let calls=0;
 const count=Math.floor(MAX_EXAM_EXPORT_PHOTO_BYTES/MAX_EXAM_PHOTO_BYTES)+1;
 const exams=Array.from({length:count},(_,index)=>application({id:'exam-'+index,attachment:{...attachment,size:MAX_EXAM_PHOTO_BYTES}}));
 await assert.rejects(buildExamExportBundle(exams,async()=>{calls++;return photo;}),/30MB/);
 assert.equal(calls,0);
});
