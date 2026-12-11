import {MAX_EXAM_PHOTO_BYTES,type PhotoUpload} from './exam-photo';

export const MAX_EXAM_PHOTO_INPUT_BYTES=10*1024*1024;
const MAX_PHOTO_PIXELS=20_000_000;

export function checkExamPhotoSource(file:Pick<File,'type'|'size'>){
 if(!['image/jpeg','image/png'].includes(file.type))throw Error('수험표 사진은 JPG 또는 PNG 파일을 선택해 주세요.');
 if(!Number.isSafeInteger(file.size)||file.size<=0||file.size>MAX_EXAM_PHOTO_INPUT_BYTES)throw Error('사진은 10MB 이하의 JPG 또는 PNG 파일을 선택해 주세요.');
}

export function examPhotoDimensions(width:number,height:number){
 if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||width*height>MAX_PHOTO_PIXELS)throw Error('사진 크기가 너무 큽니다. 수험표 부분만 캡처해 다시 선택해 주세요.');
 const scale=Math.min(1,1600/Math.max(width,height));
 return {width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale))};
}

export function examPhotoFilename(value:string){
 const stem=value.normalize('NFC').replace(/\.[^.]*$/,'').replace(/[^\p{L}\p{N}._ -]/gu,'_').replace(/^[. ]+|[. ]+$/g,'').slice(0,100).trim();
 return `${stem||'수험표'}.jpg`;
}

const abortError=()=>new DOMException('사진 처리를 취소했습니다.','AbortError');
const checkAbort=(signal?:AbortSignal)=>{if(signal?.aborted)throw abortError();};

function loadImage(url:string,signal?:AbortSignal):Promise<HTMLImageElement>{
 return new Promise((resolve,reject)=>{
  const image=new Image();
  const finish=()=>{image.onload=null;image.onerror=null;signal?.removeEventListener('abort',abort);};
  const abort=()=>{finish();image.src='';reject(abortError());};
  image.onload=()=>{finish();resolve(image);};
  image.onerror=()=>{finish();reject(Error('사진을 열지 못했습니다. 다른 JPG 또는 PNG 캡처를 선택해 주세요.'));};
  signal?.addEventListener('abort',abort,{once:true});
  if(signal?.aborted){abort();return;}
  image.src=url;
 });
}

function jpegBlob(canvas:HTMLCanvasElement,quality:number):Promise<Blob>{
 return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('사진을 처리하지 못했습니다. 다른 캡처를 선택해 주세요.')),'image/jpeg',quality));
}

/** Canvas re-encoding bounds the upload and removes the source image's EXIF metadata. */
export async function prepareExamPhoto(file:File,signal?:AbortSignal):Promise<PhotoUpload>{
 checkExamPhotoSource(file);checkAbort(signal);
 const sourceUrl=URL.createObjectURL(file);
 try{
  const image=await loadImage(sourceUrl,signal);checkAbort(signal);
  let {width,height}=examPhotoDimensions(image.naturalWidth,image.naturalHeight);
  const canvas=document.createElement('canvas'),context=canvas.getContext('2d');
  if(!context)throw Error('이 브라우저에서 사진을 처리할 수 없습니다. Chrome에서 다시 시도해 주세요.');
  let result:Blob|undefined;
  for(let sizeAttempt=0;sizeAttempt<6&&!result;sizeAttempt++){
   canvas.width=width;canvas.height=height;context.fillStyle='#fff';context.fillRect(0,0,width,height);context.drawImage(image,0,0,width,height);
   for(const quality of [.9,.8,.7,.6]){
    checkAbort(signal);const blob=await jpegBlob(canvas,quality);checkAbort(signal);
    if(blob.size<=MAX_EXAM_PHOTO_BYTES){result=blob;break;}
   }
   width=Math.max(1,Math.round(width*.8));height=Math.max(1,Math.round(height*.8));
  }
  if(!result)throw Error('사진을 충분히 줄이지 못했습니다. 수험표 부분만 캡처해 다시 선택해 주세요.');
  const bytes=new Uint8Array(await result.arrayBuffer());checkAbort(signal);
  let binary='';for(let offset=0;offset<bytes.length;offset+=8192)binary+=String.fromCharCode(...bytes.subarray(offset,offset+8192));
  return {name:examPhotoFilename(file.name),contentType:'image/jpeg',size:bytes.length,data:btoa(binary)};
 }finally{URL.revokeObjectURL(sourceUrl);}
}

/** Creates an in-memory view; it never creates a public download address. */
export function examPhotoBlob(photo:PhotoUpload):Blob{
 if(photo.contentType!=='image/jpeg'||!Number.isSafeInteger(photo.size)||photo.size<1||photo.size>MAX_EXAM_PHOTO_BYTES||typeof photo.data!=='string'||photo.data.length>Math.ceil(MAX_EXAM_PHOTO_BYTES/3)*4)throw Error('사진 파일 형식을 확인하지 못했습니다.');
 let binary:string;try{binary=atob(photo.data);}catch{throw Error('사진 파일을 열지 못했습니다.');}
 if(binary.length!==photo.size)throw Error('사진 파일을 온전히 불러오지 못했습니다. 다시 시도해 주세요.');
 const bytes=new Uint8Array(binary.length);for(let index=0;index<binary.length;index++)bytes[index]=binary.charCodeAt(index);
 return new Blob([bytes],{type:'image/jpeg'});
}
