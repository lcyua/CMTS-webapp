import React,{useId,useRef,useState} from 'react';
import './student-profile-editor.css';

type Input={currentPin:string;newPin:string};
type Props={busy:boolean;change:(payload:Input,key:string)=>Promise<boolean>};

/** A successful callback must end the old session rather than refresh its revoked token. */
export function StudentPasswordSettings({busy,change}:Props){
 const headingId=useId(),[currentPin,setCurrentPin]=useState(''),[newPin,setNewPin]=useState(''),[confirmation,setConfirmation]=useState('');
 const [submitting,setSubmitting]=useState(false),[error,setError]=useState(''),[complete,setComplete]=useState(false);
 const retry=useRef<{currentPin:string;newPin:string;key:string}|null>(null);
 const disabled=busy||submitting||complete,valid=/^\d{4}$/.test(currentPin)&&/^\d{4}$/.test(newPin)&&newPin===confirmation;
 function changeInput(setValue:(value:string)=>void,value:string){setValue(value);retry.current=null;setError('');}
 async function submit(event:React.FormEvent){
  event.preventDefault();if(disabled)return;setError('');
  if(!valid){setError('현재 PIN과 새 PIN을 숫자 4자리로 입력하고 새 PIN 두 개가 같은지 확인해 주세요.');return;}
  if(!retry.current||retry.current.currentPin!==currentPin||retry.current.newPin!==newPin)retry.current={currentPin,newPin,key:crypto.randomUUID()};
  setSubmitting(true);
  try{
   if(await change({currentPin,newPin},retry.current.key)){
    setCurrentPin('');setNewPin('');setConfirmation('');retry.current=null;setComplete(true);
   }else setError('변경을 확인하지 못했습니다. 화면의 안내를 확인해 주세요. 로그인이 종료됐다면 새 PIN으로 다시 로그인해 주세요.');
  }catch(cause){setError(cause instanceof Error?cause.message:'PIN을 변경하지 못했습니다.');}
  finally{setSubmitting(false);}
 }
 return <section className="student-password-settings" aria-labelledby={headingId}><h2 id={headingId}>내 PIN 변경</h2>
 <p className="hint">우리반 로그인에 사용하는 숫자 4자리 PIN입니다. 저장한 PIN은 담당 교사가 확인할 수 있으니 다른 서비스의 비밀번호는 사용하지 마세요. 변경하면 모든 기기의 기존 로그인이 종료됩니다.</p>
 <form className="student-password-form" method="post" onSubmit={event=>void submit(event)}>
 <label>현재 PIN<input type="password" inputMode="numeric" pattern="[0-9]{4}" minLength={4} maxLength={4} required autoComplete="current-password" value={currentPin} disabled={disabled} onChange={event=>changeInput(setCurrentPin,event.target.value)}/></label>
 <label>새 PIN<input type="password" inputMode="numeric" pattern="[0-9]{4}" minLength={4} maxLength={4} required autoComplete="new-password" value={newPin} disabled={disabled} onChange={event=>changeInput(setNewPin,event.target.value)}/></label>
 <label>새 PIN 확인<input type="password" inputMode="numeric" pattern="[0-9]{4}" minLength={4} maxLength={4} required autoComplete="new-password" value={confirmation} disabled={disabled} onChange={event=>{setConfirmation(event.target.value);setError('');}}/></label>
 <div className="actions"><button type="submit" disabled={disabled||!valid}>{submitting?'PIN 변경 중…':'내 PIN 변경 후 다시 로그인'}</button></div>
 {complete&&<p className="hint" role="status">PIN을 변경했습니다. 새 PIN으로 다시 로그인해 주세요.</p>}{error&&<p className="error" role="alert">{error}</p>}
 </form></section>;
}
