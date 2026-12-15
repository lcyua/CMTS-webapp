import React,{useId,useState} from 'react';
import type {RecordData} from './domain';
import {commandInput} from './validation';
import {groupsOf,cleaningLabels,cleaningPoints} from './cleaning-plan';
import './cleaning-plan.css';

export interface CleaningPlanProps {
 plan:RecordData;
 members:readonly RecordData[];
 teacher:boolean;
 editable:boolean;
 disabled?:boolean;
 save:(payload:RecordData)=>Promise<boolean>;
}
type Draft={id:string;version:number;groups:string[][];labels:string[];points:string[];originalGroups:string[][];originalLabels:string[];originalPoints:string[]};

function snapshot(plan:RecordData):Draft {
 const groups=groupsOf(plan).map(group=>[...group]),labels=cleaningLabels(plan),points=cleaningPoints(plan).map(String);
 return {id:plan.id,version:plan.version,groups,labels,points,originalGroups:groups.map(group=>[...group]),originalLabels:[...labels],originalPoints:[...points]};
}

export function CleaningPlan({plan,members,teacher,editable,disabled=false,save}:CleaningPlanProps){
 const helpId=useId(),[editor,setEditor]=useState<Draft|null>(null),[submitting,setSubmitting]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
 const draft=editor??snapshot(plan),locked=disabled||submitting;
 const stale=Boolean(editor&&editor.version!==plan.version);
 const dirty=Boolean(editor&&(JSON.stringify(editor.groups)!==JSON.stringify(editor.originalGroups)||JSON.stringify(editor.labels)!==JSON.stringify(editor.originalLabels)||JSON.stringify(editor.points)!==JSON.stringify(editor.originalPoints)));
 const students=members.filter(member=>member.role==='student'),activeStudents=students.filter(member=>member.active&&member.deletedAt===undefined);
 const studentName=(uid:string)=>students.find(member=>member.id===uid)?.name||'배정 학생';
 function update(next:Draft){setEditor(next);setError('');setMessage('');}
 function addZone(){
  if(locked||stale||!editable||draft.groups.length>=60)return;
  let number=draft.groups.length+1;while(draft.labels.some(label=>label.trim()===`구역 ${number}`))number++;
  update({...draft,groups:[...draft.groups,[]],labels:[...draft.labels,`구역 ${number}`],points:[...draft.points,'0']});
 }
 function toggleStudent(index:number,uid:string,checked:boolean){
  if(locked||stale||!editable)return;
  if(checked&&draft.groups.some((group,i)=>i!==index&&group.includes(uid)))return;
  update({...draft,groups:draft.groups.map((group,i)=>i!==index?group:checked?[...group,uid]:group.filter(assigned=>assigned!==uid))});
 }
 async function submit(event:React.FormEvent){
  event.preventDefault();if(locked||stale||!editable||!dirty)return;
  setError('');setMessage('');
  const payload={id:draft.id,version:draft.version,groups:draft.groups.map(group=>[...group]),labels:draft.labels.map(label=>label.trim().normalize('NFC')),...(teacher?{points:draft.points.map(Number)}:{})};
  try{
   if(teacher&&draft.points.some(value=>value.trim()===''||!/^\d+$/.test(value)||!Number.isSafeInteger(Number(value))||Number(value)>100000))throw Error('청소구역 포인트는 0~100000 사이의 정수로 입력하세요.');
   commandInput('plan',payload,'cleaning-plan-form');
   const assigned=draft.groups.flat();
   if(new Set(assigned).size!==assigned.length)throw Error('한 학생을 여러 청소구역에 중복 배정할 수 없습니다.');
   setSubmitting(true);
   if(await save(payload)){setEditor(null);setMessage('청소구역과 배정을 저장했습니다.');}
   else setError('저장하지 못했습니다. 입력한 내용을 유지했으니 화면의 안내를 확인한 뒤 다시 시도해 주세요.');
  }catch(cause){setError(cause instanceof Error?cause.message:'청소구역을 저장하지 못했습니다.');}
  finally{setSubmitting(false);}
 }
 return <section className="cleaning-plan"><h2>{plan.name} <small>v{plan.version}</small></h2>
 <p className="hint" id={helpId}>{editable?teacher?'구역별로 담당 학생을 여러 명 선택하고 이름·포인트를 수정할 수 있습니다. 새 구역을 추가한 뒤 배치 저장을 누르세요.':'구역별로 담당 학생을 여러 명 선택하거나 새 구역을 추가할 수 있습니다. 기존 구역 이름과 포인트는 교사만 수정합니다.':'한 구역에 배정된 학생과 학생 1명당 월간 보상 포인트를 확인할 수 있습니다.'}</p>
 <p className="hint">청소 포인트는 배정 학생 1명당 월간 보상이며, 교사가 월간 청소·역할 보상을 일괄 지급할 때 반영됩니다.</p>
 <form method="post" aria-label="청소구역 배치" aria-describedby={helpId} onSubmit={event=>void submit(event)}>
  <div className="cleaning-zones">{draft.groups.map((group,index)=>{
   const newZone=index>=draft.originalGroups.length,canName=editable&&(teacher||newZone),availableStudents=activeStudents.filter(member=>!group.includes(member.id));
   return <div className="cleaning-zone" key={index} role="group" aria-label={`청소구역 ${index+1}`}>
   {canName?<label>구역 {index+1} 이름<input value={draft.labels[index]} maxLength={100} required disabled={locked||stale} onChange={event=>update({...draft,labels:draft.labels.map((label,i)=>i===index?event.target.value:label)})}/></label>:<h3>{draft.labels[index]}</h3>}
   {teacher&&editable?<label>구역 {index+1} 월간 포인트 (1인당)<input type="number" min="0" max="100000" step="1" value={draft.points[index]} required disabled={locked||stale} onChange={event=>update({...draft,points:draft.points.map((points,i)=>i===index?event.target.value:points)})}/></label>:<p className="cleaning-zone-points">학생 1명당 <strong>{draft.points[index]} P / 월</strong></p>}
   <p className="assignment">{group.length?group.map(studentName).join(' · '):'미배정'}</p>
   {editable&&<details className="cleaning-students"><summary>담당 학생 선택 · {group.length}명</summary><fieldset disabled={locked||stale}><legend>{draft.labels[index]} 담당 학생</legend>
    {group.map(uid=>{const member=activeStudents.find(student=>student.id===uid);return <label className="cleaning-student-choice" key={uid}><input type="checkbox" checked onChange={event=>toggleStudent(index,uid,event.target.checked)} aria-label={`구역 ${index+1} ${studentName(uid)}`}/><span>{studentName(uid)}{!member?' · 현재 배정':''}</span></label>;})}
    {availableStudents.map(member=>{const assignedElsewhere=draft.groups.some((assigned,i)=>i!==index&&assigned.includes(member.id));return <label className="cleaning-student-choice" key={member.id}><input type="checkbox" checked={false} disabled={assignedElsewhere} onChange={event=>toggleStudent(index,member.id,event.target.checked)} aria-label={`구역 ${index+1} ${member.name}`}/><span>{member.name}{assignedElsewhere?' · 다른 구역':''}</span></label>;})}
    {!students.length&&<p className="hint">등록된 학생이 없습니다.</p>}
   </fieldset></details>}
  </div>;})}</div>
  {editable&&<div className="actions">
   <button type="button" className="secondary" disabled={locked||stale||draft.groups.length>=60} onClick={addZone}>+ 구역 추가</button>
   <button type="submit" disabled={locked||stale||!dirty}>{submitting?'저장 중…':'배치 저장'}</button>
   {editor&&<button type="button" className="secondary" disabled={locked} onClick={()=>{setEditor(null);setError('');setMessage('');}}>{stale?'최신 배치 불러오기':'변경 취소'}</button>}
  </div>}
  {editable&&draft.groups.length>=60&&<p className="hint">청소구역은 최대 60개까지 추가할 수 있습니다.</p>}
  {stale&&<p className="error" role="alert">다른 곳에서 배치가 바뀌었습니다. 최신 배치를 불러온 뒤 다시 수정하세요.</p>}
  {error&&<p className="error" role="alert">{error}</p>}{message&&<p role="status">{message}</p>}
 </form>
 </section>;
}
