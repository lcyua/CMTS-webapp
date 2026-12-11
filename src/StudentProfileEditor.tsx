import React,{useEffect,useId,useRef,useState} from 'react';
import type {RecordData,State} from './domain';
import {commandInput} from './validation';
import {parseStudentNames,type StudentNameImport} from './student-names-import';
import './student-profile-editor.css';

type Snapshot={uid:string;name:string;previousStudentNo:string;version:number};
type Editor={snapshot:Snapshot;name:string;studentNo:string};
type NameDraft={snapshot:Snapshot;name:string};
type Props={s:State;busy:boolean;save:(payload:RecordData)=>Promise<boolean>;saveNames?:(payload:RecordData)=>Promise<boolean>;remove?:(payload:RecordData)=>Promise<boolean>;restore?:(payload:RecordData)=>Promise<boolean>;changePassword?:(payload:RecordData,key:string)=>Promise<boolean>;revealPin?:(payload:{uid:string;version:number;previousStudentNo:string})=>Promise<{available:boolean;pin?:string}>};
type PinView={snapshot:Snapshot;loading:boolean;pin?:string;unavailable?:boolean;error?:string};
const normalized=(name:string)=>name.trim().normalize('NFC');
const deleted=(member:RecordData)=>Object.hasOwn(member,'deletedAt');
const snapshotOf=(member:RecordData):Snapshot=>({uid:String(member.id),name:String(member.name||''),previousStudentNo:String(member.studentNo||''),version:Number(member.profileVersion??1)});
const sameVersion=(member:RecordData|undefined,snapshot:Snapshot)=>Boolean(member&&!deleted(member)&&(member.profileVersion??1)===snapshot.version&&member.studentNo===snapshot.previousStudentNo);

/** PINs are shown only after an explicit teacher request and are never persisted by this form. */
export function StudentProfileEditor({s,busy,save,saveNames,remove,restore,changePassword,revealPin}:Props){
 const headingId=useId(),[filter,setFilter]=useState(''),[showDeleted,setShowDeleted]=useState(false),[editor,setEditor]=useState<Editor|null>(null);
 const [nameDrafts,setNameDrafts]=useState<Record<string,NameDraft>>({}),[pasted,setPasted]=useState(''),[preview,setPreview]=useState<StudentNameImport[]>([]);
 const [password,setPassword]=useState<Snapshot|null>(null),[newPin,setNewPin]=useState(''),[confirmPin,setConfirmPin]=useState('');
 const retry=useRef<{uid:string;version:number;studentNo:string;newPin:string;key:string}|null>(null);
 const [pinView,setPinView]=useState<PinView|null>(null),pinRequest=useRef(0);
 const [submitting,setSubmitting]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
 const students=s.members.filter(member=>member.role==='student'),byUid=new Map(students.map(member=>[member.id,member]));
 const shown=students.filter(member=>(showDeleted||!deleted(member))&&(!filter||`${member.studentNo} ${member.name}`.includes(filter)));
 const current=editor?byUid.get(editor.snapshot.uid):undefined,passwordCurrent=password?byUid.get(password.uid):undefined;
 const stale=Boolean(editor&&!sameVersion(current,editor.snapshot)),passwordStale=Boolean(password&&(!sameVersion(passwordCurrent,password)||!passwordCurrent?.active));
 const dirty=Boolean(editor&&(editor.name!==editor.snapshot.name||editor.studentNo!==editor.snapshot.previousStudentNo));
 const changedNames=Object.values(nameDrafts).filter(draft=>normalized(draft.name)!==normalized(draft.snapshot.name));
 const namesStale=changedNames.some(draft=>!sameVersion(byUid.get(draft.snapshot.uid),draft.snapshot));
 const previewStale=preview.some(row=>!sameVersion(byUid.get(row.uid),{...row,name:''}));
 const previewChanges=preview.filter(row=>normalized(String(byUid.get(row.uid)?.name||''))!==row.name);
 const disabled=busy||submitting,individualOpen=Boolean(editor||password);
 const hasDraft=dirty||changedNames.length>0||Boolean(password&&(newPin||confirmPin))||Boolean(pasted.trim());
 const visiblePin=pinView&&sameVersion(byUid.get(pinView.snapshot.uid),pinView.snapshot)&&byUid.get(pinView.snapshot.uid)?.active?pinView:null;
 function hidePin(){pinRequest.current++;setPinView(null);}
 useEffect(()=>{
  const hide=()=>{pinRequest.current++;setPinView(null);};
  window.addEventListener('blur',hide);document.addEventListener('visibilitychange',hide);
  return()=>{pinRequest.current++;window.removeEventListener('blur',hide);document.removeEventListener('visibilitychange',hide);};
 },[]);
 useEffect(()=>{if(pinView&&!visiblePin)hidePin();},[s.members,pinView,visiblePin]);
 useEffect(()=>{if(!pinView?.pin)return;const timer=window.setTimeout(hidePin,20000);return()=>window.clearTimeout(timer);},[pinView]);
 function clearNotice(){setError('');setMessage('');}
 function clearPassword(){setPassword(null);setNewPin('');setConfirmPin('');retry.current=null;}
 function clearWork(){hidePin();setEditor(null);setNameDrafts({});setPasted('');setPreview([]);clearPassword();clearNotice();}
 async function viewPin(member:RecordData){
  if(disabled||!revealPin||!member.active||deleted(member))return;
  const snapshot=snapshotOf(member),request=++pinRequest.current;
  setPinView({snapshot,loading:true});
  try{
   const result=await revealPin({uid:snapshot.uid,version:snapshot.version,previousStudentNo:snapshot.previousStudentNo});
   if(request!==pinRequest.current)return;
   if(result.available&&typeof result.pin==='string'&&/^\d{4}$/.test(result.pin))setPinView({snapshot,loading:false,pin:result.pin});
   else if(result.available)throw Error('PIN 응답을 확인하지 못했습니다. 다시 시도해 주세요.');
   else setPinView({snapshot,loading:false,unavailable:true});
  }catch(cause){if(request===pinRequest.current)setPinView({snapshot,loading:false,error:cause instanceof Error?cause.message:'PIN을 확인하지 못했습니다.'});}
 }
 function discardForAction(){return !hasDraft||window.confirm('작성 중인 이름·학생정보·비밀번호 입력을 취소하고 다른 작업을 진행할까요?');}
 function open(member:RecordData){
  if(disabled||deleted(member)||!discardForAction())return;
  clearWork();const snapshot=snapshotOf(member);setEditor({snapshot,name:snapshot.name,studentNo:snapshot.previousStudentNo});
 }
 function openPassword(member:RecordData){
  if(disabled||!member.active||deleted(member)||!discardForAction())return;
  clearWork();setPassword(snapshotOf(member));
 }
 function changeName(member:RecordData,value:string){
  const uid=String(member.id);setNameDrafts(drafts=>({...drafts,[uid]:{snapshot:drafts[uid]?.snapshot??snapshotOf(member),name:value}}));clearNotice();
 }
 function cancelNames(){
  if((changedNames.length||pasted.trim())&&!window.confirm('작성 중인 이름 일괄 변경을 취소할까요?'))return;
  setNameDrafts({});setPasted('');setPreview([]);clearNotice();
 }
 function readPaste(){
  clearNotice();setPreview([]);
  try{setPreview(parseStudentNames(pasted,students));}catch(cause){setError(cause instanceof Error?cause.message:'명단을 확인하지 못했습니다.');}
 }
 function applyPreview(){
  if(disabled||individualOpen||!preview.length)return;
  clearNotice();
  if(previewStale||namesStale){setError('학생정보가 바뀌었습니다. 작성 내용을 확인한 뒤 명단을 다시 미리보기하거나 변경을 취소해 주세요.');return;}
  const overwrites=preview.some(row=>nameDrafts[row.uid]&&normalized(nameDrafts[row.uid].name)!==row.name);
  if(overwrites&&!window.confirm('붙여넣은 이름으로 현재 입력란의 변경 내용을 바꿀까요?'))return;
  setNameDrafts(drafts=>{const next={...drafts};for(const row of preview){const member=byUid.get(row.uid)!;if(row.name===normalized(String(member.name||'')))delete next[row.uid];else next[row.uid]={snapshot:next[row.uid]?.snapshot??snapshotOf(member),name:row.name};}return next;});
  setPreview([]);setPasted('');setMessage('명단을 이름 입력란에 불러왔습니다. 확인한 뒤 변경한 이름을 모두 저장하세요.');
 }
 async function submitNames(event:React.FormEvent){
  event.preventDefault();if(disabled||individualOpen||!saveNames||!changedNames.length||namesStale)return;
  clearNotice();
  const changes=changedNames.map(draft=>({uid:draft.snapshot.uid,name:normalized(draft.name),version:draft.snapshot.version,previousStudentNo:draft.snapshot.previousStudentNo}));
  try{
   commandInput('memberNames',{changes},'student-names-form');
   setSubmitting(true);
   if(await saveNames({changes})){setNameDrafts(drafts=>{const next={...drafts};for(const change of changes)delete next[change.uid];return next;});setMessage(`${changes.length}명의 이름을 한 번에 저장했습니다. 학번·계정·비밀번호는 유지됩니다.`);}else setError('이름 저장을 완료하지 못했습니다. 작성 내용은 유지됩니다. 연결 상태와 화면의 오류 안내를 확인해 주세요.');
  }catch(cause){setError(cause instanceof Error?cause.message:'학생 이름을 저장하지 못했습니다.');}
  finally{setSubmitting(false);}
 }
 async function submitProfile(event:React.FormEvent){
  event.preventDefault();if(!editor||disabled||stale||!dirty)return;
  clearNotice();const payload={...editor.snapshot,name:normalized(editor.name),studentNo:editor.studentNo};
  try{
   commandInput('memberProfile',payload,'student-profile-form');
   if(students.some(member=>member.id!==payload.uid&&member.studentNo===payload.studentNo))throw Error('이미 등록된 학번입니다. 삭제·비활성 학생의 학번도 중복 사용할 수 없습니다.');
   if(payload.studentNo!==payload.previousStudentNo&&!window.confirm(`학번을 ${payload.previousStudentNo}에서 ${payload.studentNo}(으)로 바꿀까요? 이후 새 학번으로 로그인하며 기존 계정·비밀번호·포인트·기록은 유지됩니다.`))return;
   setSubmitting(true);
   if(await save(payload)){setEditor(null);setMessage('학생 이름·학번을 저장했습니다. 기존 계정과 비밀번호는 유지됩니다.');}else setError('학생정보 저장을 완료하지 못했습니다. 작성 내용과 화면의 오류 안내를 확인해 주세요.');
  }catch(cause){setError(cause instanceof Error?cause.message:'학생정보를 저장하지 못했습니다.');}
  finally{setSubmitting(false);}
 }
 async function changeStatus(member:RecordData,restoring:boolean){
  const action=restoring?restore:remove;if(disabled||!action||!discardForAction())return;
  const details=restoring?'학생 목록과 로그인을 다시 사용할 수 있게 합니다. 기존 계정과 기록은 유지되며 자리·역할·편집 권한은 다시 배정해야 합니다.':'학생 목록과 로그인에서 제외합니다. 포인트·신청 기록은 보존하고 자리·청소·역할 배정과 편집 권한은 해제합니다.';
  if(!window.confirm(`${member.studentNo} ${member.name} 학생을 ${restoring?'복원':'삭제'}할까요?\n${details}`))return;
  clearWork();setSubmitting(true);
  try{if(await action({uid:member.id,version:member.profileVersion??1,previousStudentNo:member.studentNo}))setMessage(restoring?'학생을 복원했습니다.':'학생을 삭제했습니다. 기존 기록은 보존했습니다.');}
  catch(cause){setError(cause instanceof Error?cause.message:'학생 상태를 변경하지 못했습니다.');}
  finally{setSubmitting(false);}
 }
 async function submitPassword(event:React.FormEvent){
  event.preventDefault();if(disabled||!password||passwordStale||!changePassword)return;
  clearNotice();
  try{
   if(!/^\d{4}$/.test(newPin)||newPin!==confirmPin)throw Error('새 비밀번호를 숫자 4자리로 입력하고 두 입력이 같은지 확인하세요.');
   const payload={uid:password.uid,version:password.version,previousStudentNo:password.previousStudentNo,newPin};
   if(!retry.current||retry.current.uid!==password.uid||retry.current.version!==password.version||retry.current.studentNo!==password.previousStudentNo||retry.current.newPin!==newPin)retry.current={uid:password.uid,version:password.version,studentNo:password.previousStudentNo,newPin,key:crypto.randomUUID()};
   if(!window.confirm(`${password.previousStudentNo} ${password.name} 학생의 비밀번호를 변경할까요?\n이 학생의 기존 로그인·기기 알림 연결이 종료되며 새 비밀번호로 다시 로그인해야 합니다.`))return;
   setSubmitting(true);
   if(await changePassword(payload,retry.current.key)){clearPassword();setMessage('선택한 학생의 비밀번호를 변경했습니다. 새 비밀번호는 학생에게 개별적으로 알려 주세요.');}else setError('비밀번호 변경을 완료하지 못했습니다. 입력한 값을 유지한 채 다시 시도하면 같은 요청으로 확인합니다. 화면의 오류 안내도 확인해 주세요.');
  }catch(cause){setError(cause instanceof Error?cause.message:'비밀번호를 변경하지 못했습니다.');}
  finally{setSubmitting(false);}
 }
 function closeIndividual(){if(!discardForAction())return;setEditor(null);clearPassword();clearNotice();}
 return <section className="student-profile-editor" aria-labelledby={headingId}><h2 id={headingId}>학생 관리</h2>
 <p className="hint">여러 학생의 이름을 입력란에서 고친 뒤 한 번에 저장할 수 있습니다. 학번·비밀번호 변경과 학생 삭제는 선택한 학생에게만 적용됩니다. 현재 PIN은 ‘현재 PIN 보기’를 누른 교사에게만 잠시 표시됩니다. 기존 PIN은 학생이 새 화면에서 로그인하거나 PIN을 변경한 뒤부터 확인할 수 있습니다.</p>
 <div className="student-management-toolbar"><label>학생 찾기<input type="search" value={filter} onChange={event=>setFilter(event.target.value)} placeholder="이름 또는 학번"/></label><label className="student-deleted-toggle"><input type="checkbox" checked={showDeleted} onChange={event=>setShowDeleted(event.target.checked)}/>삭제한 학생 표시</label></div>
 <form onSubmit={event=>void submitNames(event)}>
 <div className="student-profile-table"><table><thead><tr><th scope="col">학번</th><th scope="col">이름 · 여러 명 수정 가능</th><th scope="col">상태</th><th scope="col">개별 관리</th></tr></thead><tbody>{shown.map(member=><tr key={member.id} className={deleted(member)?'student-row-deleted':nameDrafts[member.id]?'student-row-editing':''}><td>{member.studentNo}</td><td>{deleted(member)?member.name:<input aria-label={`${member.studentNo} ${member.name} 이름`} value={nameDrafts[member.id]?.name??String(member.name||'')} maxLength={100} disabled={disabled||individualOpen||!saveNames} onChange={event=>changeName(member,event.target.value)} autoComplete="off"/>}</td><td>{deleted(member)?'삭제됨':member.active?'활성':'비활성'}</td><td><div className="student-row-actions">{deleted(member)?<button type="button" className="secondary" disabled={disabled||!restore} onClick={()=>void changeStatus(member,true)}>복원</button>:<><button type="button" className="secondary" disabled={disabled} aria-label={`${member.name} 이름·학번 수정`} onClick={()=>open(member)}>학번·개별 수정</button><button type="button" className="secondary" disabled={disabled||!changePassword||!member.active} title={!member.active?'학생을 활성화한 뒤 비밀번호를 변경할 수 있습니다.':undefined} onClick={()=>openPassword(member)}>비밀번호 변경</button><button type="button" className="secondary" disabled={disabled||!revealPin||!member.active||Boolean(pinView?.loading)} aria-label={`${member.name} 현재 PIN 보기`} onClick={()=>void viewPin(member)}>현재 PIN 보기</button><button type="button" className="secondary student-delete" disabled={disabled||!remove} onClick={()=>void changeStatus(member,false)}>학생 삭제</button></>}</div></td></tr>)}</tbody></table></div>
 {!shown.length&&<p>표시할 학생이 없습니다.</p>}
 {namesStale&&<p className="error" role="alert">이름을 작성하는 동안 학생정보가 바뀌었습니다. 변경 내용을 확인한 뒤 취소하고 최신 정보로 다시 입력하세요.</p>}
 <div className="student-bulk-actions"><button type="submit" disabled={disabled||individualOpen||!saveNames||!changedNames.length||namesStale}>{submitting?'저장 중…':`변경한 이름 ${changedNames.length}명 모두 저장`}</button><button type="button" className="secondary" disabled={disabled||(!Object.keys(nameDrafts).length&&!pasted)} onClick={cancelNames}>이름 변경 취소</button></div>
 {filter&&changedNames.some(draft=>!shown.some(member=>member.id===draft.snapshot.uid))&&<p className="hint">검색 결과에 보이지 않는 학생의 이름 변경도 함께 저장됩니다.</p>}
 </form>
 <details className="student-names-import"><summary>스프레드시트에서 이름 한 번에 붙여넣기</summary><p className="hint">‘학번 / 이름’ 두 열만 복사하세요. 등록된 학번과 정확히 맞춰 이름만 바꾸며 비밀번호 열은 가져오지 않습니다. 앞자리 0을 유지해 주세요.</p><label>학번·이름 명단<textarea value={pasted} disabled={disabled||individualOpen||!saveNames} onChange={event=>{const value=event.target.value;setPasted(value.slice(0,51201));setPreview([]);clearNotice();if(value.length>51200)setError('명단은 50KB 이하로 나누어 붙여넣어 주세요.');}} placeholder={'학번\t이름\n01101\t새 이름'}/></label><button type="button" className="secondary" disabled={disabled||individualOpen||!saveNames||!pasted.trim()} onClick={readPaste}>붙여넣기 미리보기</button>
 {preview.length>0&&<div className="student-names-preview"><h3>{preview.length}명 확인 · 이름 변경 {previewChanges.length}명</h3><div className="student-profile-table"><table><thead><tr><th>학번</th><th>현재 이름</th><th>불러올 이름</th></tr></thead><tbody>{preview.map(row=><tr key={row.uid}><td>{row.previousStudentNo}</td><td>{byUid.get(row.uid)?.name}</td><td>{row.name}</td></tr>)}</tbody></table></div>{previewStale&&<p className="error" role="alert">미리보기 후 학생정보가 바뀌었습니다. 다시 미리보기해 주세요.</p>}<button type="button" disabled={disabled||individualOpen||previewStale||namesStale} onClick={applyPreview}>이름 입력란에 적용</button></div>}
 </details>
 {editor&&<form className="student-profile-form" onSubmit={event=>void submitProfile(event)}>
 <h3>{editor.snapshot.name} 학생정보 수정</h3><label>이름<input name="studentName" value={editor.name} maxLength={100} required disabled={disabled} onChange={event=>{setEditor({...editor,name:event.target.value});clearNotice();}} autoComplete="off"/></label><label>학번<input name="studentNumber" value={editor.studentNo} inputMode="numeric" pattern="[0-9]{1,30}" maxLength={30} required disabled={disabled} onChange={event=>{setEditor({...editor,studentNo:event.target.value});clearNotice();}} autoComplete="off"/><small>앞자리 0을 포함해 입력하세요. 삭제·비활성 학생을 포함해 다른 학생의 학번은 사용할 수 없습니다.</small></label>
 {stale&&<p className="error" role="alert">학생정보가 바뀌었거나 학생이 삭제됐습니다. 작성 내용을 확인하고 최신 정보를 불러오세요.</p>}
 <div className="actions"><button type="submit" disabled={disabled||stale||!dirty}>학생정보 저장</button><button type="button" className="secondary" disabled={disabled||!current||deleted(current)} onClick={()=>current&&open(current)}>최신 정보 불러오기</button><button type="button" className="secondary" disabled={disabled} onClick={closeIndividual}>닫기</button></div></form>}
 {password&&<form className="student-password-form" method="post" autoComplete="off" onSubmit={event=>void submitPassword(event)}><h3>{password.previousStudentNo} {password.name} 비밀번호 변경</h3><p className="hint">이 학생의 4자리 비밀번호만 변경합니다. 저장한 PIN은 교사가 확인할 수 있습니다. 기존 로그인·기기 알림 연결은 종료됩니다.</p><label>새 비밀번호<input type="password" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} minLength={4} value={newPin} required disabled={disabled} autoComplete="new-password" onChange={event=>{if(event.target.value!==newPin)retry.current=null;setNewPin(event.target.value);clearNotice();}}/></label><label>새 비밀번호 확인<input type="password" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} minLength={4} value={confirmPin} required disabled={disabled} autoComplete="new-password" onChange={event=>{setConfirmPin(event.target.value);clearNotice();}}/></label>{passwordStale&&<p className="error" role="alert">학생정보나 활성 상태가 바뀌었습니다. 입력 내용을 확인하고 학생을 다시 선택해 주세요.</p>}<div className="actions"><button type="submit" disabled={disabled||passwordStale||!changePassword||!/^\d{4}$/.test(newPin)||newPin!==confirmPin}>{submitting?'변경 중…':'선택 학생 비밀번호 변경'}</button><button type="button" className="secondary" disabled={disabled} onClick={closeIndividual}>닫기</button></div></form>}
 {visiblePin&&<div className="student-pin-view" role="region" aria-label="선택 학생 현재 PIN"><div className="student-pin-view-heading"><h3>{visiblePin.snapshot.previousStudentNo} {visiblePin.snapshot.name} 현재 PIN</h3><button type="button" className="secondary" onClick={hidePin}>PIN 숨기기</button></div>{visiblePin.loading?<p role="status">PIN을 확인하고 있습니다…</p>:visiblePin.pin?<><p className="student-current-pin" aria-label="현재 PIN">{visiblePin.pin}</p><p className="hint">20초 뒤 자동으로 숨깁니다. 다른 창으로 이동해도 숨겨집니다. 학생에게 개별적으로 알려 주세요.</p></>:visiblePin.unavailable?<p role="status">아직 확인할 수 없습니다. 기존 PIN은 학생이 새 화면에서 다음에 로그인하거나 PIN을 변경한 뒤부터 확인할 수 있습니다. 현재 PIN을 자동으로 바꾸지는 않습니다.</p>:<p className="error" role="alert">{visiblePin.error}</p>}</div>}
 {individualOpen&&<p className="hint">개별 수정 창을 닫으면 여러 학생의 이름을 다시 입력할 수 있습니다.</p>}
 {students.some(member=>!member.active&&!deleted(member))&&<p className="hint">비활성 학생의 비밀번호는 학생을 활성화한 뒤 변경할 수 있습니다.</p>}
 {message&&<p role="status">{message}</p>}{error&&<p className="error" role="alert">{error}</p>}
 </section>;
}
