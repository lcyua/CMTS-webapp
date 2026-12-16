import React,{useEffect,useMemo,useRef,useState} from 'react';
import {kstDate} from './domain';
import {quizBankDraft,QUIZ_BANK_TEMPLATE,type QuizBankDraft,type QuizBankResult} from './quiz-bank';
import {parseQuizBankFile,createQuizBankWorkbookTemplate} from './quiz-bank-excel';
import {quizBatchSchedule,type QuizBatchInput} from './quiz-batch';
import './quiz-bank.css';

interface Props {disabled:boolean;onApply:(draft:QuizBankDraft)=>boolean;onApprove?:(payload:QuizBatchInput,key:string)=>Promise<boolean>}

function download(bytes:BlobPart,name:string,type:string){const link=document.createElement('a'),url=URL.createObjectURL(new Blob([bytes],{type}));link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}

export function QuizBankImport({disabled,onApply,onApprove}:Props){
 const [bank,setBank]=useState<QuizBankResult|null>(null),[filename,setFilename]=useState(''),[selected,setSelected]=useState<number|null>(null),[date,setDate]=useState(kstDate()),[startDate,setStartDate]=useState(kstDate());
 const [reading,setReading]=useState(false),[approving,setApproving]=useState(false),[completed,setCompleted]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const sequence=useRef(0),input=useRef<HTMLInputElement|null>(null),retry=useRef<{input:string;key:string}|null>(null);
 const today=kstDate(),row=bank?.rows.find(row=>row.row===selected),busy=disabled||reading||approving,locked=busy||completed;
 useEffect(()=>()=>{sequence.current++;},[]);
 const schedule=useMemo(()=>{
  if(!bank||!bank.rows.length)return {payload:null,error:''};
  try{return {payload:quizBatchSchedule(bank.rows,startDate,today),error:''};}
  catch(cause){return {payload:null,error:cause instanceof Error?cause.message:'출제 날짜와 문제 내용을 확인해 주세요.'};}
 },[bank,startDate,today]);
 const allValid=Boolean(bank&&bank.rows.length===bank.total&&!bank.issues.length&&schedule.payload),blankDates=bank?.rows.filter(entry=>!entry.date).length||0;
 async function load(file:File|undefined){
  const request=++sequence.current;setBank(null);setSelected(null);setFilename('');setError('');setNotice('');setCompleted(false);retry.current=null;
  if(!file){setReading(false);return;}
  setReading(true);
  try{
   const parsed=await parseQuizBankFile(file);
   if(request===sequence.current){setBank(parsed);setFilename(file.name);setNotice(`${parsed.total}개 행 중 ${parsed.rows.length}개 문제를 검토할 수 있습니다. 아직 저장하지 않았습니다.`);}
  }catch(cause){if(request===sequence.current)setError(cause instanceof Error?cause.message:'문제은행 파일을 읽지 못했습니다.');}
  finally{if(request===sequence.current){setReading(false);if(input.current)input.current.value='';}}
 }
 function clear(){sequence.current++;setBank(null);setSelected(null);setFilename('');setReading(false);setCompleted(false);setError('');setNotice('');retry.current=null;if(input.current)input.current.value='';}
 async function template(excel:boolean){
  if(busy)return;setError('');
  try{if(excel){const bytes=await createQuizBankWorkbookTemplate();download(new Uint8Array(bytes).buffer,'우리반-문제은행-템플릿.xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');}else download(QUIZ_BANK_TEMPLATE,'우리반-문제은행-템플릿.csv','text/csv;charset=utf-8');}
  catch(cause){setError(cause instanceof Error?cause.message:'템플릿을 내려받지 못했습니다.');}
 }
 function apply(){
  if(!row||locked)return;
  try{const draft=quizBankDraft(row,date,today);if(onApply(draft)){setError('');setNotice('선택한 문제를 아래의 새 초안으로 불러왔습니다. 내용을 확인하고 ‘사용 중’을 켠 뒤 저장하면 출제됩니다.');}}
  catch(cause){setError(cause instanceof Error?cause.message:'출제 날짜를 확인해 주세요.');}
 }
 async function approve(){
  if(locked||!onApprove||!bank||!allValid||!schedule.payload)return;
  const payload=schedule.payload,dates=payload.rows.map(entry=>entry.date).sort();
  if(!window.confirm(`${payload.rows.length}문제를 한 번에 승인·저장할까요?\n출제 기간: ${dates[0]} ~ ${dates.at(-1)}\n각 출제 날짜에 하루 한 문제씩 사용됩니다. 기존 문제를 덮어쓰지 않습니다.`))return;
  const serialized=JSON.stringify(payload);if(!retry.current||retry.current.input!==serialized)retry.current={input:serialized,key:crypto.randomUUID()};
  setApproving(true);setError('');setNotice('');
  try{
   if(await onApprove(payload,retry.current.key)){setCompleted(true);retry.current=null;setNotice(`${payload.rows.length}문제를 한 번에 승인·저장했습니다. 각 출제 날짜에 하루 한 문제씩 표시됩니다.`);}
   else setError('일괄 저장 완료를 확인하지 못했습니다. 화면의 오류 안내를 확인하고 같은 내용으로 다시 시도해 주세요.');
  }catch(cause){setError(cause instanceof Error?cause.message:'일괄 저장하지 못했습니다. 같은 내용으로 다시 시도해 주세요.');}
  finally{setApproving(false);}
 }
 return <details className="quiz-bank-import"><summary>엑셀·CSV 문제은행에서 한 번에 가져오기</summary>
  <p>Excel(.xlsx) 또는 CSV 파일로 최대 200문제를 올리고, 전체 미리보기를 확인한 뒤 한 번에 승인·저장할 수 있습니다.</p>
  <p className="hint">Excel은 첫 번째 시트만 읽습니다. 파일 선택·미리보기만으로는 저장하지 않습니다. 머리글은 날짜, 문제, 보기1, 보기2, 보기3, 보기4, 정답, 해설입니다. 원본 문제은행은 교사만 접근할 수 있게 보관하세요.</p>
  <div className="actions"><button type="button" className="secondary" disabled={busy} onClick={()=>void template(true)}>Excel 템플릿 다운로드</button><button type="button" className="secondary" disabled={busy} onClick={()=>void template(false)}>CSV 템플릿 다운로드</button>{bank&&<button type="button" className="secondary" disabled={busy} onClick={clear}>불러온 파일 비우기</button>}</div>
  <label>문제은행 Excel 또는 CSV 파일<input ref={input} type="file" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" disabled={busy} onChange={event=>void load(event.target.files?.[0])}/></label>
  {reading&&<p role="status">파일을 읽고 있습니다…</p>}{notice&&<p role="status">{notice}</p>}{error&&<p className="error" role="alert">{error}</p>}
  {bank&&<>
   <p className="hint">{filename} · 전체 {bank.total}문제 · 유효 {bank.rows.length}개 · 오류 {bank.issues.length}개 · 최대 200문제 / 파일 1MB</p>
   {bank.issues.length>0&&<div className="error" role="alert"><p>오류 행이 있으면 전체 승인·저장을 할 수 없습니다. 원본 파일을 수정한 뒤 다시 올려 주세요.</p><ul>{bank.issues.map(issue=><li key={issue.row}>{issue.row}행: {issue.message}</li>)}</ul></div>}
   {bank.rows.length>0&&<>
    <div className="quiz-bank-bulk" aria-label="문제 전체 승인">
     <h3>전체 문제 승인·저장</h3>
     {blankDates>0&&<label>날짜 없는 문제의 시작 출제일<input type="date" aria-label="일괄 출제 시작일" value={startDate} min={today} disabled={locked} onChange={event=>{setStartDate(event.target.value);setError('');setNotice('');retry.current=null;}}/></label>}
     <p className="hint">{blankDates>0?`날짜가 빈 ${blankDates}문제는 시작일부터 하루 한 문제씩 배치합니다. 주말도 포함하며 파일에 적힌 날짜는 유지합니다. `:''}아래 출제 날짜를 확인하세요. 기존 활성 문제와 날짜가 겹치거나 입력 오류가 있으면 전체를 저장하지 않습니다.</p>
     {schedule.error&&<p className="error" role="alert">{schedule.error}</p>}
     {onApprove?<button type="button" disabled={locked||!allValid} onClick={()=>void approve()}>{approving?'전체 문제 저장 중…':completed?`${bank.total}문제 승인·저장 완료`:`전체 ${bank.total}문제 승인·저장`}</button>:<p className="hint">이 화면에서는 선택한 한 문제를 새 초안으로 불러올 수 있습니다.</p>}
    </div>
    <div className="quiz-bank-list" role="region" aria-label="문제은행 전체 미리보기" tabIndex={0}><table><thead><tr><th>한 문제 선택</th><th>파일 행</th><th>출제 날짜</th><th>문제 · 보기 · 정답 · 해설</th></tr></thead><tbody>{bank.rows.map((entry,index)=><tr key={entry.row} className={entry.row===selected?'selected':''}><td><input aria-label={`${entry.row}행 문제 선택`} type="radio" name="quiz-bank-row" checked={entry.row===selected} disabled={locked} onChange={()=>{setSelected(entry.row);setDate(entry.date>=today?entry.date:today);setError('');}}/></td><td>{entry.row}</td><td>{schedule.payload?.rows[index]?.date||entry.date||'날짜 확인 필요'}{!entry.date&&schedule.payload&&<small className="quiz-bank-date-note">자동 배치</small>}</td><td><p className="quiz-bank-question">{entry.question}</p><details className="quiz-bank-row-details"><summary>{`보기·정답·해설 확인 (${entry.row}행)`}</summary><ol>{entry.options.map((option,i)=><li key={i}>{option}</li>)}</ol><p><b>정답: 보기 {entry.answer}</b></p>{entry.explanation&&<p className="quiz-bank-explanation">해설: {entry.explanation}</p>}</details></td></tr>)}</tbody></table></div>
    {row&&<div className="quiz-bank-preview"><h3>한 문제씩 새 초안으로 불러오기</h3><p className="quiz-bank-question">{row.question}</p><ol>{row.options.map((option,index)=><li key={index}>{option}</li>)}</ol><p><b>정답: 보기 {row.answer}</b></p>{row.explanation&&<p className="quiz-bank-explanation">해설: {row.explanation}</p>}<label>출제 날짜<input type="date" aria-label="문제은행 출제 날짜" value={date} min={today} required disabled={locked} onChange={event=>setDate(event.target.value)}/></label><p className="hint">한 문제만 따로 편집하려면 새 초안으로 불러온 뒤 아래 편집폼에서 저장하세요. 전체 승인·저장 버튼은 위에 있습니다.</p><button type="button" className="secondary" disabled={locked||!date} onClick={apply}>선택한 문제를 새 초안으로 불러오기</button></div>}
   </>}
  </>}
 </details>;
}
