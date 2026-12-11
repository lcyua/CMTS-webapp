/** Kept outside class state and command audit inputs; only this small descriptor is public to its owner/teacher. */
export type ExamAttachment={id:string;name:string;contentType:'image/jpeg';size:number};
export type PhotoUpload={name:string;contentType:'image/jpeg';data:string;size:number};
export type ExamPhotoUpload=PhotoUpload;
export const MAX_EXAM_PHOTO_BYTES=300*1024;

function object(value:unknown):asserts value is Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw Error('수험표 사진 형식을 확인하세요.');
}
function properties(value:Record<string,unknown>,allowed:string[]){
 if(Object.keys(value).length!==allowed.length||Object.keys(value).some(key=>!allowed.includes(key)))throw Error('수험표 사진 항목을 확인하세요.');
}
function metadata(value:Record<string,unknown>){
 if(typeof value.name!=='string'||!value.name.trim()||value.name.length>120||/[\\/\u0000-\u001f\u007f]/.test(value.name)||!/^.+\.jpe?g$/i.test(value.name)||value.name.startsWith('.'))throw Error('수험표 사진 파일 이름을 확인하세요.');
 if(value.contentType!=='image/jpeg'||!Number.isSafeInteger(value.size)||Number(value.size)<1||Number(value.size)>MAX_EXAM_PHOTO_BYTES)throw Error('수험표 사진은 300KB 이하의 JPG 파일이어야 합니다.');
}
export function validateExamAttachment(value:unknown):asserts value is ExamAttachment{
 object(value);properties(value,['id','name','contentType','size']);metadata(value);
 if(typeof value.id!=='string'||!/^[a-f0-9]{64}$/.test(value.id))throw Error('수험표 사진 정보를 확인하세요.');
}

/** Header checks bound dimensions and reject truncated/non-JPEG input; rendering remains the browser decoder's job. */
function jpeg(bytes:Uint8Array){
 if(bytes.length<14||bytes[0]!==0xff||bytes[1]!==0xd8||bytes[bytes.length-2]!==0xff||bytes[bytes.length-1]!==0xd9)throw Error('올바른 JPG 수험표 사진을 선택하세요.');
 let position=2,frame=false;
 while(position<bytes.length-2){
  if(bytes[position++]!==0xff)break;
  while(bytes[position]===0xff)position++;
  const marker=bytes[position++];
  if(marker===undefined||marker===0||marker===0xd8||marker===0xd9||marker===0x01||marker>=0xd0&&marker<=0xd7)break;
  const length=(bytes[position]<<8)|bytes[position+1];
  if(length<2||position+length>bytes.length-2)break;
  if([0xc0,0xc1,0xc2].includes(marker)){
   if(length<8)break;
   const height=(bytes[position+3]<<8)|bytes[position+4],width=(bytes[position+5]<<8)|bytes[position+6];
   if(!width||!height||width>4096||height>4096||width*height>16000000)throw Error('수험표 사진 크기가 너무 큽니다. 사진을 줄인 뒤 다시 선택하세요.');
   frame=true;
  }
  if(marker===0xda){if(frame)return;break;}
  position+=length;
 }
 throw Error('올바른 JPG 수험표 사진을 선택하세요.');
}
export function validateExamPhoto(value:unknown):asserts value is PhotoUpload{
 object(value);properties(value,['name','contentType','data','size']);metadata(value);
 if(typeof value.data!=='string'||value.data.length>Math.ceil(MAX_EXAM_PHOTO_BYTES/3)*4||value.data.length%4!==0||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value.data))throw Error('수험표 사진 데이터를 확인하세요.');
 const nativeDecode=(Uint8Array as unknown as {fromBase64?:(data:string,options:{lastChunkHandling:'strict'})=>Uint8Array}).fromBase64;
 const nativeEncode=(Uint8Array.prototype as unknown as {toBase64?:()=>string}).toBase64;
 let bytes:Uint8Array;
 if(typeof nativeDecode==='function'&&typeof nativeEncode==='function'){
  // Workers with native Base64 support avoid an intermediate binary string.
  try{bytes=nativeDecode.call(Uint8Array,value.data,{lastChunkHandling:'strict'});}catch{throw Error('수험표 사진 데이터를 확인하세요.');}
  if(bytes.length!==value.size||nativeEncode.call(bytes)!==value.data)throw Error('수험표 사진 크기를 확인하세요.');
 }else{
  let decoded:string;try{decoded=atob(value.data);}catch{throw Error('수험표 사진 데이터를 확인하세요.');}
  if(decoded.length!==value.size||btoa(decoded)!==value.data)throw Error('수험표 사진 크기를 확인하세요.');
  // Avoid the string iterator/callback allocation cost at the 300KiB boundary.
  bytes=new Uint8Array(decoded.length);for(let index=0;index<decoded.length;index++)bytes[index]=decoded.charCodeAt(index);
 }
 jpeg(bytes);
}
