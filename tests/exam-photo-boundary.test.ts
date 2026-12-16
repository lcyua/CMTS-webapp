import test from 'node:test';
import assert from 'node:assert/strict';
import {MAX_EXAM_PHOTO_BYTES,validateExamPhoto,type PhotoUpload} from '../src/exam-photo';
import {syntheticPhoto} from './helpers/exam-photo-fixture';

/** Pad a synthetic 8x8 JPEG with legal COM segments; no student image is used. */
function boundaryPhoto():PhotoUpload{
 const source=Buffer.from(syntheticPhoto().data,'base64'),chunks=[source.subarray(0,2)];let remaining=MAX_EXAM_PHOTO_BYTES-source.length;
 while(remaining){const length=Math.min(remaining,65537),segment=Buffer.alloc(length);assert.ok(length>=4);segment[0]=0xff;segment[1]=0xfe;segment[2]=(length-2)>>8;segment[3]=(length-2)&0xff;chunks.push(segment);remaining-=length;}
 chunks.push(source.subarray(2));const bytes=Buffer.concat(chunks);
 return {...syntheticPhoto(),data:bytes.toString('base64'),size:bytes.length};
}

test('the maximum 300KiB JPEG passes structural validation and round-trips canonical bytes',()=>{
 const photo=boundaryPhoto();assert.equal(photo.size,MAX_EXAM_PHOTO_BYTES);
 assert.doesNotThrow(()=>validateExamPhoto(photo));
 assert.equal(Buffer.from(photo.data,'base64').length,MAX_EXAM_PHOTO_BYTES);
 assert.equal(Buffer.from(photo.data,'base64').toString('base64'),photo.data);
 // This checks transport/header validation; it is not a browser rendering test.
});

test('oversized or truncated boundary JPEG payloads are rejected',()=>{
 const photo=boundaryPhoto();
 assert.throws(()=>validateExamPhoto({...photo,size:MAX_EXAM_PHOTO_BYTES+1}),/300KB/);
 const truncated=Buffer.from(photo.data,'base64').subarray(0,-1);
 assert.throws(()=>validateExamPhoto({...photo,size:truncated.length,data:truncated.toString('base64')}),/JPG/);
 assert.throws(()=>validateExamPhoto({...photo,data:photo.data+'AAAA'}),/데이터/);
});

test('native Base64 APIs validate the same boundary and reject altered canonical data',()=>{
 const decodeDescriptor=Object.getOwnPropertyDescriptor(Uint8Array,'fromBase64'),encodeDescriptor=Object.getOwnPropertyDescriptor(Uint8Array.prototype,'toBase64');let decoded=0,encoded=0;
 try{
  Object.defineProperty(Uint8Array,'fromBase64',{configurable:true,value:function(this:unknown,data:string,options:{lastChunkHandling:string}){assert.equal(this,Uint8Array);assert.deepEqual(options,{lastChunkHandling:'strict'});decoded++;return new Uint8Array(Buffer.from(data,'base64'));}});
  Object.defineProperty(Uint8Array.prototype,'toBase64',{configurable:true,value:function(this:Uint8Array){encoded++;return Buffer.from(this).toString('base64');}});
  const photo=boundaryPhoto();assert.doesNotThrow(()=>validateExamPhoto(photo));assert.equal(decoded,1);assert.equal(encoded,1);
  assert.ok(syntheticPhoto().data.endsWith('Q=='));
  assert.throws(()=>validateExamPhoto({...syntheticPhoto(),data:syntheticPhoto().data.replace(/Q==$/,'R==')}),/크기/);
  assert.throws(()=>validateExamPhoto({...photo,size:photo.size-1}),/크기/);
 }finally{
  if(decodeDescriptor)Object.defineProperty(Uint8Array,'fromBase64',decodeDescriptor);else Reflect.deleteProperty(Uint8Array,'fromBase64');
  if(encodeDescriptor)Object.defineProperty(Uint8Array.prototype,'toBase64',encodeDescriptor);else Reflect.deleteProperty(Uint8Array.prototype,'toBase64');
 }
});

test('a missing native encoder forces the portable fallback without calling a partial decoder',()=>{
 const decodeDescriptor=Object.getOwnPropertyDescriptor(Uint8Array,'fromBase64'),encodeDescriptor=Object.getOwnPropertyDescriptor(Uint8Array.prototype,'toBase64');
 try{
  Object.defineProperty(Uint8Array,'fromBase64',{configurable:true,value:()=>{throw Error('Partial native implementation must not be called');}});
  Object.defineProperty(Uint8Array.prototype,'toBase64',{configurable:true,value:undefined});
  assert.doesNotThrow(()=>validateExamPhoto(boundaryPhoto()));
 }finally{
  if(decodeDescriptor)Object.defineProperty(Uint8Array,'fromBase64',decodeDescriptor);else Reflect.deleteProperty(Uint8Array,'fromBase64');
  if(encodeDescriptor)Object.defineProperty(Uint8Array.prototype,'toBase64',encodeDescriptor);else Reflect.deleteProperty(Uint8Array.prototype,'toBase64');
 }
});
