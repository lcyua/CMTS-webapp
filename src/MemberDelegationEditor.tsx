import React,{useState} from 'react';
import type {RecordData,State} from './domain';
import {leadershipRole,validateLeadershipInput,type LeadershipInput,type LeadershipKind} from './leadership';
import './member-delegation-editor.css';

type Props={s:State;busy:boolean;updateMember:(payload:RecordData)=>Promise<boolean>;saveLeadership:(payload:LeadershipInput)=>Promise<boolean>};
const kinds:LeadershipKind[]=['president','vicePresident'];
function read(s:State):{value:LeadershipInput|null;error:string}{try{return {value:{president:leadershipRole(s,'president'),vicePresident:leadershipRole(s,'vicePresident')},error:''};}catch(cause){return {value:null,error:cause instanceof Error?cause.message:'역할 정보를 확인하지 못했습니다.'};}}
const sameSnapshot=(a:LeadershipInput,b:LeadershipInput)=>kinds.every(kind=>a[kind].roleId===b[kind].roleId&&a[kind].version===b[kind].version);

export function MemberDelegationEditor({s,busy,updateMember,saveLeadership}:Props){
 const [draft,setDraft]=useState<LeadershipInput|null>(null),[submitting,setSubmitting]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
 const current=read(s),value=draft??current.value,stale=Boolean(draft&&(!current.value||!sameSnapshot(draft,current.value)));
 const students=s.members.filter(member=>member.role==='student'&&member.deletedAt===undefined),locked=busy||submitting;
 const dirty=Boolean(draft&&current.value&&JSON.stringify(draft)!==JSON.stringify(current.value));
 function changeRole(kind:LeadershipKind,uid:string,checked:boolean){
  if(locked||stale||!value)return;
  const next=structuredClone(value);next[kind].uid=checked?uid:'';
  if(checked){const other=kind==='president'?'vicePresident':'president';if(next[other].uid===uid)next[other].uid='';}
  setDraft(next);setError('');setMessage('');
 }
 function changePoints(kind:LeadershipKind,amount:string){if(!value)return;setDraft({...value,[kind]:{...value[kind],points:amount===''?NaN:Number(amount)}});setError('');setMessage('');}
 async function save(event:React.FormEvent){
  event.preventDefault();if(locked||stale||!draft||!dirty)return;setError('');setMessage('');
  try{validateLeadershipInput(draft);setSubmitting(true);if(await saveLeadership(draft)){setDraft(null);setMessage('실장·부실장과 월간 포인트를 저장했습니다.');}}
  catch(cause){setError(cause instanceof Error?cause.message:'실장·부실장 설정을 저장하지 못했습니다.');}
  finally{setSubmitting(false);}
 }
 async function member(payload:RecordData){if(locked)return;setError('');setMessage('');setSubmitting(true);try{await updateMember(payload);}catch(cause){setError(cause instanceof Error?cause.message:'학생 상태를 저장하지 못했습니다.');}finally{setSubmitting(false);}}
 return <section className='member-delegation-editor'><h2>학생 상태 · 실장 위임</h2>
 <p className='hint'>실장과 부실장은 각각 한 명씩 선택합니다. 같은 학생에게 두 역할을 지정할 수 없습니다. 월간 포인트는 ‘월간 청소·역할 보상 일괄 지급’에서 함께 지급하며 0 P이면 지급하지 않습니다. 실장·부실장과 포인트는 아래 저장 버튼으로 함께 저장합니다. 활성·관리 권한은 체크 즉시 저장됩니다.</p>
 {current.error&&<p className='error' role='alert'>{current.error}</p>}
 <form aria-label='실장·부실장 설정' onSubmit={event=>void save(event)}>
 {value&&<div className='leadership-points'>{kinds.map(kind=><label key={kind}>{kind==='president'?'실장':'부실장'} 포인트 (P/월)<input type='number' name={kind+'Points'} min={0} max={100000} step={1} required value={Number.isNaN(value[kind].points)?'':value[kind].points} disabled={locked||stale} onChange={event=>changePoints(kind,event.target.value)}/></label>)}</div>}
 <div className='member-delegation-table'><table><thead><tr><th scope='col'>학생</th><th scope='col'>활성</th><th scope='col'>실장</th><th scope='col'>부실장</th><th scope='col'>관리 권한</th></tr></thead><tbody>{students.map(student=><tr key={student.id}><th scope='row'>{student.studentNo} {student.name}</th>
 <td><label className='member-check'><input type='checkbox' aria-label={`${student.name} 활성`} checked={Boolean(student.active)} disabled={locked} onChange={event=>void member({uid:student.id,active:event.target.checked,delegations:student.delegations??[]})}/><span className='member-mobile-label'>활성</span></label></td>
 {kinds.map(kind=><td key={kind}><label className='member-check'><input type='checkbox' aria-label={`${student.name} ${kind==='president'?'실장':'부실장'}`} checked={value?.[kind].uid===student.id} disabled={locked||stale||!value||!student.active&&value[kind].uid!==student.id} onChange={event=>changeRole(kind,student.id,event.target.checked)}/><span className='member-mobile-label'>{kind==='president'?'실장':'부실장'}</span></label></td>)}
 <td><div className='member-permissions'>{['seat','cleaning'].map(delegation=><label key={delegation}><input type='checkbox' checked={student.delegations?.includes(delegation)||false} disabled={locked} onChange={event=>void member({uid:student.id,active:student.active,delegations:event.target.checked?[...(student.delegations||[]),delegation]:(student.delegations||[]).filter((item:string)=>item!==delegation)})}/>{delegation==='seat'?'좌석 편집':'청소 관리'}</label>)}</div></td>
 </tr>)}</tbody></table></div>
 {stale&&<p className='error' role='alert'>역할 설정이 다른 곳에서 변경되었습니다. 최신 설정을 불러온 뒤 다시 수정하세요.</p>}
 <div className='actions'><button type='submit' disabled={locked||stale||!value||!dirty}>{submitting?'저장 중…':'실장·부실장 포인트 저장'}</button><button type='button' className='secondary' disabled={locked||!draft} onClick={()=>{setDraft(null);setError('');setMessage('');}}>{stale?'최신 설정 불러오기':'역할 변경 취소'}</button></div>
 {error&&<p className='error' role='alert'>{error}</p>}{message&&<p role='status'>{message}</p>}
 </form></section>;
}
