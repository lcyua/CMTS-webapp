import React,{useRef,useState} from 'react';
import type {State} from './domain';
import {canonicalStudentPasswordResetInput,type StudentPasswordResetInput} from './student-password-reset';

type Props={s:State;busy:boolean;reset:(payload:StudentPasswordResetInput,key:string)=>Promise<boolean>};
export function StudentPasswordReset({s,busy,reset}:Props){
 const [submitting,S]=useState(false),[message,M]=useState(''),[error,E]=useState('');
 const retry=useRef<{input:string;key:string}|null>(null);
 const students=s.members.filter(member=>member.role==='student'&&member.deletedAt===undefined);
 async function submit(){
  if(busy||submitting||!students.length)return;
  E('');M('');
  try{
   const payload=canonicalStudentPasswordResetInput({students:students.map(member=>({uid:member.id,version:member.profileVersion??1,previousStudentNo:member.studentNo}))});
   if(!window.confirm(`삭제되지 않은 학생 ${students.length}명의 비밀번호를 모두 0000으로 초기화할까요?\n비활성 학생도 포함하며 비활성 상태는 유지합니다. 모든 학생의 기존 로그인과 기기 알림 연결이 종료됩니다. 교사 계정은 바뀌지 않습니다.`))return;
   const input=JSON.stringify(payload);if(!retry.current||retry.current.input!==input)retry.current={input,key:crypto.randomUUID()};
   S(true);if(await reset(payload,retry.current.key)){retry.current=null;M(`${students.length}명의 비밀번호를 모두 0000으로 초기화했습니다. 학생은 새 비밀번호로 다시 로그인하세요.`);}else E('초기화 결과를 확인하지 못했습니다. 연결 상태와 화면 안내를 확인한 뒤 같은 요청으로 다시 시도해 주세요.');
  }catch(cause){E(cause instanceof Error?cause.message:'전체 비밀번호를 초기화하지 못했습니다.');}finally{S(false);}
 }
 return <section aria-label="전체 학생 비밀번호 초기화"><h2>전체 학생 비밀번호 초기화</h2><p className="hint">삭제되지 않은 학생 {students.length}명의 비밀번호를 모두 숫자 4자리 0000으로 바꿉니다. 비활성 학생도 포함하며 활성 상태·명단·포인트·신청 기록은 유지합니다. 초기화 후 학생의 기존 로그인과 기기 알림 연결은 종료됩니다.</p><button type="button" className="secondary" disabled={busy||submitting||!students.length} onClick={()=>void submit()}>{submitting?'전체 초기화 중…':'전체 학생 비밀번호 0000 초기화'}</button>{message&&<p role="status">{message}</p>}{error&&<p role="alert" className="error">{error}</p>}</section>;
}
