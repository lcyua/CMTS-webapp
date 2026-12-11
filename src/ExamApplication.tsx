import React, {useEffect,useRef,useState} from 'react';
import {kstDate, RecordData, State} from './domain';
import {formatExamTime} from './exam-time';
import type {PhotoUpload} from './exam-photo';
import {examPhotoBlob,prepareExamPhoto} from './exam-photo-client';
import {formatExamPeriods} from './exam-periods';
import './exam-photo.css';

type Props = {s:State; disabled:boolean; save:(p:RecordData)=>Promise<boolean>};

export function ExamApplication({s,disabled,save}:Props){
 const [editing,setEditing]=useState<RecordData|null>(null);
 const [submitting,setSubmitting]=useState(false);
 const [error,setError]=useState('');
 const [periodStart,setPeriodStart]=useState(''),[periodEnd,setPeriodEnd]=useState('');
 const [photo,setPhoto]=useState<PhotoUpload|null>(null),[preview,setPreview]=useState(''),[preparing,setPreparing]=useState(false);
 const fileInput=useRef<HTMLInputElement>(null),photoRequest=useRef(0),photoController=useRef<AbortController|null>(null),previewUrl=useRef('');
 const mounted=useRef(true);
 const locked=disabled||submitting;
 const pending=s.exams.filter(exam=>exam.status==='pending');
 function clearPhoto(){
  photoRequest.current++;photoController.current?.abort();photoController.current=null;
  if(previewUrl.current)URL.revokeObjectURL(previewUrl.current);previewUrl.current='';
  setPhoto(null);setPreview('');setPreparing(false);if(fileInput.current)fileInput.current.value='';
 }
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;photoRequest.current++;photoController.current?.abort();if(previewUrl.current)URL.revokeObjectURL(previewUrl.current);};},[]);
 function edit(exam:RecordData|null){
  clearPhoto();setEditing(exam);setPeriodStart(exam?.periodStart?String(exam.periodStart):'');setPeriodEnd(exam?.periodEnd?String(exam.periodEnd):'');setError('');
 }
 async function choosePhoto(file:File|undefined){
  clearPhoto();if(!file)return;
  const request=++photoRequest.current,controller=new AbortController();photoController.current=controller;setPreparing(true);setError('');
  try{
   const prepared=await prepareExamPhoto(file,controller.signal);
   if(!mounted.current||request!==photoRequest.current)return;
   const url=URL.createObjectURL(examPhotoBlob(prepared));previewUrl.current=url;setPhoto(prepared);setPreview(url);
  }catch(cause){if(mounted.current&&request===photoRequest.current&&!controller.signal.aborted)setError(cause instanceof Error?cause.message:'사진을 처리하지 못했습니다. 다시 선택해 주세요.');}
  finally{if(mounted.current&&request===photoRequest.current){setPreparing(false);photoController.current=null;}}
 }
 async function submit(event:React.FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(locked||preparing)return;
  const form=event.currentTarget;
  const values=Object.fromEntries(new FormData(form));
  setError('');setSubmitting(true);
  try{
   if(!periodStart||!periodEnd||Number(periodStart)>Number(periodEnd))throw Error('인정교시의 시작·끝을 1~7교시 순서로 선택해 주세요.');
   if(await save({...values,periodStart:Number(periodStart),periodEnd:Number(periodEnd),...(photo?{photoUpload:photo}:{}),...(editing?{id:editing.id,version:editing.version??1}:{})})){
    if(mounted.current){edit(null);form.reset();}
   }
  }catch(e){if(mounted.current)setError(e instanceof Error?e.message:'신청을 저장하지 못했습니다.');}
  finally{if(mounted.current)setSubmitting(false);}
 }
 return <section className="exam-application">
  <h2>{editing?'출석인정결석 신청 수정':'출석인정결석 신청'}</h2>
  <form className="examform" key={editing?`${editing.id}_${editing.version??1}`:'new'} onSubmit={submit}>
   <label>시험 종목<select name="typeId" defaultValue={editing?.typeId||s.examTypes.find(type=>type.active)?.id||''} required disabled={locked}>
    <option value="" disabled>시험 종목 선택</option>
    {s.examTypes.filter(type=>type.active||type.id===editing?.typeId).map(type=><option value={type.id} key={type.id}>{type.name}{type.active?'':' (접수 중지)'}</option>)}
   </select></label>
   <label>시험일<input type="date" name="date" min={kstDate()} defaultValue={editing?.date||''} required disabled={locked}/></label>
   <label>시작 시간<input type="time" name="start" defaultValue={editing?.start||''} required disabled={locked}/></label>
   <fieldset className="exam-periods" disabled={locked}><legend>인정교시</legend>
    <label>시작교시<select name="periodStart" value={periodStart} required onChange={event=>{const start=event.target.value;setPeriodStart(start);if(periodEnd&&Number(periodEnd)<Number(start))setPeriodEnd('');}}><option value="" disabled>시작교시 선택</option>{Array.from({length:7},(_,index)=>index+1).map(period=><option key={period} value={period}>{period}교시</option>)}</select></label>
    <label>끝교시<select name="periodEnd" value={periodEnd} required onChange={event=>setPeriodEnd(event.target.value)}><option value="" disabled>끝교시 선택</option>{Array.from({length:7},(_,index)=>index+1).map(period=><option key={period} value={period} disabled={!!periodStart&&period<Number(periodStart)}>{period}교시</option>)}</select></label>
   </fieldset>
   <div className="exam-upload"><label>수험표 캡처 사진<input ref={fileInput} type="file" accept="image/jpeg,image/png" disabled={locked} onChange={event=>void choosePhoto(event.target.files?.[0])}/></label>
    <p className="exam-upload-hint"><a href="https://www.q-net.or.kr/" target="_blank" rel="noopener noreferrer">큐넷</a>에서 수험표를 확인하고 캡처한 사진을 첨부해 주세요. JPG·PNG, 10MB 이하 사진을 자동으로 줄여 저장합니다.</p>
    {editing?.attachment&&!photo&&<p className="exam-upload-hint">기존 수험표 사진이 있습니다. 새 사진을 선택하지 않으면 그대로 유지됩니다.</p>}
    {preparing&&<p role="status">사진을 준비하고 있습니다…</p>}
    {preview&&photo&&<div className="exam-upload-preview"><img src={preview} alt="첨부할 수험표 캡처 미리보기"/><p>{photo.name} · {Math.ceil(photo.size/1024)}KB · 새 사진으로 저장됩니다.</p><button type="button" className="secondary" disabled={locked} onClick={clearPhoto}>사진 선택 취소</button></div>}
   </div>
   <div className="exam-submit-actions"><button disabled={locked||preparing||!s.examTypes.some(type=>type.active)}>{submitting?'저장 중…':editing?'수정 저장':'신청 제출'}</button>
   {editing&&<button type="button" className="secondary" disabled={submitting} onClick={()=>edit(null)}>수정 취소</button>}</div>
  </form>
  {editing?.end&&<p>수정하면 시작 시간만 저장합니다. 이전 신청의 종료 시간은 변경 이력에 보관됩니다.</p>}
  {!s.examTypes.some(type=>type.active)&&<p>현재 접수 중인 시험 종목이 없습니다.</p>}
  {error&&<p role="alert" className="error">{error}</p>}
  {pending.length>0&&<div><h3>대기 중인 내 신청 수정</h3>{pending.map(exam=><div className="row" key={exam.id}>
   <span>{exam.typeName} · {exam.date} {formatExamTime(exam)} · 인정교시 {formatExamPeriods(exam)}</span>
   <button type="button" className="secondary" disabled={locked} onClick={()=>edit(exam)}>신청 수정</button>
  </div>)}</div>}
 </section>;
}
