import test from 'node:test';
import assert from 'node:assert/strict';
import {MAX_STUDENT_NAMES_BYTES,parseStudentNames} from '../src/student-names-import';

const members=[
 {id:'s1',role:'student',studentNo:'00101',name:'이전 이름',active:true,profileVersion:3},
 {id:'s2',role:'student',studentNo:'00102',name:'두 번째',active:false},
 {id:'removed',role:'student',studentNo:'00103',name:'삭제 학생',active:false,deletedAt:1234},
 {id:'teacher',role:'teacher',studentNo:'00104',name:'교사',active:true}
];

test('pasted spreadsheet names preserve exact student numbers and profile snapshots, including inactive students',()=>{
 const before=structuredClone(members);
 assert.deepEqual(parseStudentNames('\uFEFF학번\t이름\r\n00101\t  새 이름  \r\n00102\t두 번째\r\n',members),[
  {uid:'s1',name:'새 이름',version:3,previousStudentNo:'00101'},
  {uid:'s2',name:'두 번째',version:1,previousStudentNo:'00102'}
 ]);
 assert.deepEqual(members,before);
});

test('CSV and TSV accept optional exact headers and correctly decode quoted fields',()=>{
 assert.equal(parseStudentNames('studentNo,name\n"00101","김, 하늘"',members)[0].name,'김, 하늘');
 assert.equal(parseStudentNames('00101,"김""하늘"\n',members)[0].name,'김"하늘');
 assert.equal(parseStudentNames('00101\t김, 하늘\n',members)[0].name,'김, 하늘');
 assert.equal(parseStudentNames('\r\n \n00101\t새 이름\n',members)[0].name,'새 이름');
 assert.equal(parseStudentNames('\n00101,새 이름\n\n',members)[0].uid,'s1');
 const decomposed='\u1100\u1161';
 assert.equal(parseStudentNames(`00101, ${decomposed} `,members)[0].name,'가');
});

test('unknown, deleted, teacher, duplicate or ambiguous numbers cannot yield a partial import',()=>{
 for(const text of ['00101,정상\n99999,미등록','101,앞자리 누락','00103,삭제 학생','00104,교사','00101,첫 번째\n00101,두 번째'])assert.throws(()=>parseStudentNames(text,members),/학번|학생/);
 assert.throws(()=>parseStudentNames('00101,새 이름',[...members,{...members[0],id:'duplicate'}]),/여러 명/);
});

test('credentials and extra columns, missing cells, malformed quoting and controls are refused',()=>{
 for(const text of ['학번,이름,비밀번호\n00101,이름,1234','00101,이름,1234','00101,',' ,이름','00101','00101,"닫힘"내용','00101,"닫히지 않음','00101,이"름','00101,"두\n줄"','00101,"이\t름"','00101,"끝줄\n"','"00101\n",이름','00101,이\u0000름','00101,'+'가'.repeat(101)])assert.throws(()=>parseStudentNames(text,members));
 assert.throws(()=>parseStudentNames('\t\n',members),/학번/);
 assert.throws(()=>parseStudentNames('학번,이름\n',members),/머리글/);
 assert.throws(()=>parseStudentNames('',members),/붙여넣어/);
});

test('row, byte and stale profile-version limits fail before returning any changes',()=>{
 const roster=Array.from({length:61},(_,index)=>({id:'s'+index,role:'student',active:true,studentNo:String(index).padStart(5,'0'),name:'기존'}));
 const text=roster.map(member=>member.studentNo+',변경').join('\n');
 assert.equal(parseStudentNames(text.split('\n').slice(0,60).join('\n'),roster).length,60);
 assert.throws(()=>parseStudentNames(text,roster),/60명/);
 assert.throws(()=>parseStudentNames('x'.repeat(MAX_STUDENT_NAMES_BYTES+1),members),/50KB/);
 assert.throws(()=>parseStudentNames('00101,이름',[{...members[0],profileVersion:0}]),/새로 불러온/);
});
