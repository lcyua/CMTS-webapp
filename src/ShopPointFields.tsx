import React,{useEffect,useId,useRef} from 'react';
import './shop-point-fields.css';

type Mode='spend'|'earn';
type Props={price:number|string;pointMode:Mode;disabled:boolean;onChange:(price:string,mode:Mode)=>void};

/** Editors keep an unsigned magnitude; the selected operation supplies the visible sign. */
export function ShopPointFields({price,pointMode,disabled,onChange}:Props){
 const inputId=useId(),hintId=useId(),input=useRef<HTMLInputElement>(null);
 const magnitude=String(price),signed=magnitude===''?'':`${pointMode==='earn'?'+':'-'}${magnitude}`;
 useEffect(()=>{
  const amount=Number(magnitude),valid=magnitude!==''&&/^\d{1,6}$/.test(magnitude)&&Number.isSafeInteger(amount)&&amount<=100000&&(pointMode==='spend'||amount>0);
  input.current?.setCustomValidity(valid?'':pointMode==='earn'?'획득 포인트는 1~100000 사이의 정수로 입력하세요.':'소모 포인트는 0~100000 사이의 정수로 입력하세요.');
 },[magnitude,pointMode]);
 return <div className="shop-point-fields">
 <fieldset className="shop-point-modes" disabled={disabled}><legend>포인트 종류</legend>
 <label className="shop-point-mode"><input type="radio" name="pointMode" value="spend" checked={pointMode==='spend'} onChange={()=>onChange(magnitude,'spend')}/>포인트 소모</label>
 <label className="shop-point-mode"><input type="radio" name="pointMode" value="earn" checked={pointMode==='earn'} onChange={()=>onChange(magnitude,'earn')}/>포인트 획득</label>
 </fieldset>
 <label htmlFor={inputId}>포인트 (P)<input ref={input} id={inputId} name="price" type="text" inputMode="numeric" pattern={'(?:\\+|-)?[0-9]{1,6}'} maxLength={7} value={signed} required disabled={disabled} autoComplete="off" aria-describedby={hintId} onChange={event=>{
  const value=event.target.value;if(!/^[+-]?\d*$/.test(value))return;
  const mode=value.startsWith('+')?'earn':value.startsWith('-')?'spend':pointMode;
  onChange(value.replace(/^[+-]/,''),mode);
 }}/></label>
 <p className="hint" id={hintId}>{pointMode==='earn'?'획득 항목은 +100처럼 표시하며 교사가 신청을 승인한 뒤 지급합니다.':'소모 항목은 -100처럼 표시하며 신청 시 예약하고 승인 시 사용합니다.'}</p>
 </div>;
}
