import React,{useEffect,useRef,useState} from 'react';
import type {RecordData} from './domain';
import type {PhotoUpload} from './exam-photo';
import {examPhotoBlob,examPhotoFilename} from './exam-photo-client';
import './exam-photo.css';

type Props={examId:string;attachment:RecordData;load:(examId:string)=>Promise<PhotoUpload>;disabled?:boolean};

export function ExamPhoto({examId,attachment,load,disabled=false}:Props){
 const [photo,setPhoto]=useState<{url:string;name:string}|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const generation=useRef(0),currentUrl=useRef(''),dialog=useRef<HTMLDialogElement>(null);
 const clearUrl=()=>{if(currentUrl.current)URL.revokeObjectURL(currentUrl.current);currentUrl.current='';};
 useEffect(()=>{
  generation.current++;clearUrl();setPhoto(null);setBusy(false);setError('');
  return()=>{generation.current++;clearUrl();};
 },[examId,attachment.id]);
 useEffect(()=>{
  if(photo){if(dialog.current&&!dialog.current.open)dialog.current.showModal();}
  else if(dialog.current?.open)dialog.current.close();
 },[photo]);
 function close(){generation.current++;clearUrl();setPhoto(null);setBusy(false);}
 async function open(){
  if(disabled||busy)return;
  const request=++generation.current;setError('');setBusy(true);
  try{
   const result=await load(examId);
   if(request!==generation.current)return;
   const url=URL.createObjectURL(examPhotoBlob(result));clearUrl();currentUrl.current=url;
   setPhoto({url,name:examPhotoFilename(result.name)});
  }catch(cause){if(request===generation.current)setError(cause instanceof Error?cause.message:'사진을 불러오지 못했습니다. 다시 시도해 주세요.');}
  finally{if(request===generation.current)setBusy(false);}
 }
 return <div className="exam-photo-control">
  <button type="button" className="secondary" disabled={disabled||busy} onClick={()=>void open()}>{busy?'사진 불러오는 중…':'수험표 사진 보기'}</button>
  {busy&&<button type="button" className="text" onClick={close}>취소</button>}
  {error&&<p className="error" role="alert">{error}</p>}
  <dialog ref={dialog} className="exam-photo-dialog" aria-label="수험표 캡처 사진" onCancel={event=>{event.preventDefault();close();}}>
   <div className="exam-photo-heading"><h2>수험표 캡처 사진</h2><button type="button" className="secondary" onClick={close}>닫기</button></div>
   {photo&&<><img src={photo.url} alt="학생이 첨부한 수험표 캡처"/><a className="exam-photo-download" href={photo.url} download={photo.name}>사진파일 저장</a></>}
  </dialog>
 </div>;
}
