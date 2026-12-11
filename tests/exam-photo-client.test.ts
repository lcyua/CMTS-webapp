import test from 'node:test';
import assert from 'node:assert/strict';
import {checkExamPhotoSource,examPhotoBlob,examPhotoDimensions,examPhotoFilename,MAX_EXAM_PHOTO_INPUT_BYTES,prepareExamPhoto} from '../src/exam-photo-client';
import {MAX_EXAM_PHOTO_BYTES} from '../src/exam-photo';

test('photo picker refuses executable or excessive input before a browser decoder is used',()=>{
 for(const type of ['image/svg+xml','text/html','application/octet-stream',''])assert.throws(()=>checkExamPhotoSource({type,size:100}),/JPG|PNG/);
 for(const size of [0,-1,NaN,1.5,MAX_EXAM_PHOTO_INPUT_BYTES+1])assert.throws(()=>checkExamPhotoSource({type:'image/jpeg',size}),/10MB/);
 checkExamPhotoSource({type:'image/jpeg',size:MAX_EXAM_PHOTO_INPUT_BYTES});checkExamPhotoSource({type:'image/png',size:1});
});

test('photo dimensions retain small screenshots, bound large screenshots and reject decode bombs',()=>{
 assert.deepEqual(examPhotoDimensions(800,600),{width:800,height:600});
 assert.deepEqual(examPhotoDimensions(2400,3200),{width:1200,height:1600});
 assert.deepEqual(examPhotoDimensions(3200,2400),{width:1600,height:1200});
 for(const [width,height] of [[0,800],[800,0],[-1,800],[1.5,400],[5000,5000],[Infinity,100]])assert.throws(()=>examPhotoDimensions(width,height),/사진 크기/);
});

test('download names are harmless local JPEG names with bounded length',()=>{
 assert.equal(examPhotoFilename('../../ticket<script>.png'),'_.._ticket_script_.jpg');
 assert.equal(examPhotoFilename('수험표 캡처.PNG'),'수험표 캡처.jpg');
 assert.equal(examPhotoFilename('.png'),'수험표.jpg');
 assert.ok(examPhotoFilename('가'.repeat(300)+'.png').length<=104);
});

test('photo views reject oversized or incomplete authenticated payloads',async()=>{
 const valid={name:'ticket.jpg',contentType:'image/jpeg' as const,size:4,data:btoa('test')};
 const blob=examPhotoBlob(valid);assert.equal(blob.type,'image/jpeg');assert.equal(await blob.text(),'test');
 assert.throws(()=>examPhotoBlob({...valid,size:5}),/온전히/);
 assert.throws(()=>examPhotoBlob({...valid,size:MAX_EXAM_PHOTO_BYTES+1}),/형식/);
 assert.throws(()=>examPhotoBlob({...valid,data:'not-base64!!'}),/열지/);
 assert.throws(()=>examPhotoBlob({...valid,contentType:'image/svg+xml'} as any),/형식/);
});

test('a cancelled image preparation does not create a preview or decode the source',async()=>{
 const controller=new AbortController();controller.abort();
 await assert.rejects(prepareExamPhoto({type:'image/png',size:100} as File,controller.signal),{name:'AbortError'});
});
