import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPair,exportJWK,exportPKCS8,SignJWT} from 'jose';
import worker from '../worker/index';
import {encode,decode} from '../worker/store';
import {seed} from '../src/seed';
import {syntheticPhoto} from './helpers/exam-photo-fixture';

test('Worker HTTP verifies identities, membership, roles, revocation and private responses',async()=>{
 const original=globalThis.fetch;
 const {privateKey,publicKey}=await generateKeyPair('RS256',{extractable:true});
 const jwk={...await exportJWK(publicKey),kid:'fixture-key',alg:'RS256',use:'sig'};
 const project='demo-class-portal',classId='fixture-class';
 const prefix=`projects/${project}/databases/(default)/documents/`;
 const docs=new Map<string,{fields:any;updateTime:string}>();let version=1,commits=0,databaseDown=false;
 docs.set(prefix+`classes/${classId}/private/state`,{fields:encode(seed()).mapValue.fields,updateTime:String(version)});
 const accounts=new Map(['teacher','student1','student2','outsider'].map(uid=>[uid,{localId:uid,validSince:'0',disabled:false}]));
 globalThis.fetch=async(input,init)=>{
  const url=String(input);
  if(url==='https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')return Response.json({keys:[jwk]});
  if(url==='https://oauth2.googleapis.com/token')return Response.json({access_token:'fixture-oauth-token',expires_in:3600});
  if(url===`https://identitytoolkit.googleapis.com/v1/projects/${project}/accounts:lookup`){
   const uid=JSON.parse(String(init?.body)).localId[0];return Response.json({users:accounts.has(uid)?[accounts.get(uid)]:[]});
  }
  if(url.startsWith('https://firestore.googleapis.com/')){
   if(databaseDown)return Response.json({error:{status:'UNAVAILABLE'}},{status:503});
   if(url.endsWith(':runQuery')){
    const q=JSON.parse(String(init?.body)).structuredQuery,parent=url.slice(url.indexOf('projects/'),-':runQuery'.length);
    const collection=`${parent}/${q.from[0].collectionId}/`;
    let rows=[...docs.entries()].filter(([name])=>name.startsWith(collection)&&!name.slice(collection.length).includes('/')).map(([name,doc])=>({name,...doc}));
    const field=(doc:typeof rows[number],path:string):any=>path==='__name__'?doc.name:path.split('.').reduce((value:any,key)=>value?.[key],decode({mapValue:{fields:doc.fields}}));
    if(q.where){const f=q.where.fieldFilter,value=decode(f.value);rows=rows.filter(doc=>{const actual=field(doc,f.field.fieldPath);return f.op==='EQUAL'?actual===value:f.op==='GREATER_THAN_OR_EQUAL'?actual>=value:f.op==='GREATER_THAN'?actual>value:f.op==='IN'?value.includes(actual):false;});}
    rows.sort((a,b)=>{for(const order of q.orderBy){const av=field(a,order.field.fieldPath),bv=field(b,order.field.fieldPath);if(av===bv)continue;const sign=av>bv?1:-1;return order.direction==='DESCENDING'?-sign:sign;}return 0;});
    if(q.startAt){const values=q.startAt.values.map((value:any)=>'referenceValue'in value?value.referenceValue:decode(value));rows=rows.filter(doc=>{for(let i=0;i<q.orderBy.length;i++){const actual=field(doc,q.orderBy[i].field.fieldPath);if(actual===values[i])continue;return q.orderBy[i].direction==='DESCENDING'?actual<values[i]:actual>values[i];}return false;});}
    return Response.json(rows.slice(0,q.limit).map(document=>({document})));
   }
   if(url.endsWith(':batchGet')){
    const {documents}=JSON.parse(String(init?.body));
    return Response.json(documents.map((name:string)=>{const doc=docs.get(name);return doc?{found:{name,...doc}}:{missing:name};}).reverse());
   }
   if(url.endsWith(':commit')){
    const {writes}=JSON.parse(String(init?.body));
    for(const write of writes){const name=write.update?.name||write.delete;const previous=docs.get(name);const condition=write.currentDocument;if(condition&&(condition.exists===false?!!previous:condition.updateTime&&condition.updateTime!==previous?.updateTime))return Response.json({error:{status:'FAILED_PRECONDITION'}},{status:400});}
    for(const write of writes){const name=write.update?.name||write.delete;if(write.delete)docs.delete(name);else docs.set(name,{fields:write.update.fields,updateTime:String(++version)});}commits++;
    return Response.json({});
   }
   const name=url.slice(url.indexOf('projects/'));const doc=docs.get(name);
   return doc?Response.json({name,...doc}):new Response('{}',{status:404});
  }
  throw Error('Fixture denied an unexpected outbound request: '+url.split('?')[0]);
 };
 const env={FIREBASE_PROJECT_ID:project,CLASS_ID:classId,ALLOWED_ORIGINS:'https://fixture.example',FIREBASE_WEB_API_KEY:'fixture-public-key',FIREBASE_SERVICE_ACCOUNT:JSON.stringify({project_id:project,client_email:'fixture@example.invalid',private_key:await exportPKCS8(privateKey)}),STUDENT_PIN_PEPPER:'fixture-only-'.repeat(4)};
 async function token(uid:string,authTime=Math.floor(Date.now()/1000)){
  return new SignJWT({auth_time:authTime}).setProtectedHeader({alg:'RS256',kid:jwk.kid}).setIssuer(`https://securetoken.google.com/${project}`).setAudience(project).setSubject(uid).setIssuedAt().setExpirationTime('5m').sign(privateKey);
 }
 async function request(uid:string|null,action:string,p:object={},key:string=crypto.randomUUID(),classOverride=classId){
  const headers:Record<string,string>={'Content-Type':'application/json',Origin:'https://fixture.example'};if(uid)headers.Authorization='Bearer '+await token(uid);
  return worker.fetch(new Request('https://fixture-api.example/portal',{method:'POST',headers,body:JSON.stringify({classId:classOverride,action,p,key})}),env);
 }
 try{
  assert.equal((await request(null,'readState')).status,401);
  assert.equal((await request(null,'readExamPhoto',{examId:'fixture-exam'})).status,401);
  assert.equal((await request('student1','readExamPhoto',{examId:'../other-class'})).status,400);
  const oversized=await worker.fetch(new Request('https://fixture-api.example/portal',{method:'POST',headers:{Origin:'https://fixture.example'},body:'x'.repeat(440*1024+1)}),env);
  assert.equal(oversized.status,413,'Photo payloads remain bounded even without a truthful Content-Length');
  assert.equal((await request('outsider','readState')).status,400);
  assert.equal((await request('student1','readState',{},crypto.randomUUID(),'other-class')).status,403);
  const response=await request('student1','readState');assert.equal(response.status,200);
  assert.equal(response.headers.get('Cache-Control'),'no-store');
  const state:any=await response.json();
  for(const table of ['lots','events','requests','attempts','exams','inbox'])assert.ok(state[table].every((row:any)=>row.uid==='student1'));
  assert.ok(state.quizzes.every((quiz:any)=>!('answer'in quiz)&&!('explanation'in quiz)));
  assert.deepEqual(state.audits,[]);assert.deepEqual(state.payouts,[]);
  const beforeCommits=commits;
  assert.equal((await request('student1','points',{uid:'student1',amount:100,reason:'forbidden'})).status,400);
  assert.equal(commits,beforeCommits,'Rejected student commands must not write');
  const teacherState:any=await(await request('teacher','readState')).json();assert.equal(teacherState.quizzes[0].answer,2);
  // Insert two valid JPEG comment segments before its image markers. The entire
  // fixture is synthetic, over 65KiB and still below the 300KiB attachment limit.
  const small=syntheticPhoto(),raw=atob(small.data),commentLength=40002;
  const comment=String.fromCharCode(0xff,0xfe,commentLength>>8,commentLength&255)+'x'.repeat(commentLength-2);
  const padded=raw.slice(0,2)+comment+comment+raw.slice(2);
  const photo={...small,data:btoa(padded),size:padded.length};assert.ok(photo.size>65536);
  const examPayload={typeId:'electrical-technician',date:'2099-01-01',start:'10:00',periodStart:1,periodEnd:3,photoUpload:photo};
  assert.ok(new TextEncoder().encode(JSON.stringify(examPayload)).length>65536);
  const beforeUpload=commits;
  const upload=await request('student1','exam',examPayload,'http-photo');assert.equal(upload.status,200,JSON.stringify(await upload.clone().json()));
  assert.equal(commits,beforeUpload+1,'An accepted large photo and exam must share one atomic commit');
  assert.equal((await request('student1','exam',examPayload,'http-photo')).status,200);assert.equal(commits,beforeUpload+1,'Identical retries must not add another photo');
  assert.equal((await request('student1','exam',{...examPayload,photoUpload:{...photo,name:'different.jpg'}},'http-photo')).status,400);assert.equal(commits,beforeUpload+1);
  const withExam:any=await(await request('student1','readState')).json(),exam=withExam.exams.find((row:any)=>row.typeId===examPayload.typeId&&row.date===examPayload.date);
  assert.ok(exam?.attachment?.id);assert.equal(exam.periodStart,1);assert.equal(exam.periodEnd,3);
  const photoPrefix=prefix+`classes/${classId}/examAttachments/`;
  assert.equal([...docs.keys()].filter(name=>name.startsWith(photoPrefix)).length,1);
  for(const [name,document] of docs)if(!name.startsWith(photoPrefix))assert.equal(JSON.stringify(document).includes(photo.data),false,'Photo bytes must be absent from state/history/audit/receipts: '+name);
  for(const uid of ['student1','teacher']){
   const read=await request(uid,'readExamPhoto',{examId:exam.id,expectedAttachmentId:exam.attachment.id});assert.equal(read.status,200);assert.equal(read.headers.get('Cache-Control'),'no-store');assert.deepEqual(await read.json(),photo);
  }
  for(const uid of [null,'student2','outsider'])assert.equal((await request(uid,'readExamPhoto',{examId:exam.id})).status,uid===null?401:400);
  assert.equal((await request('student1','readExamPhoto',{examId:'missing-exam'})).status,400);
  assert.equal((await request('student1','readExamPhoto',{examId:exam.id,expectedAttachmentId:'a'.repeat(64)})).status,400);
  assert.equal((await request('teacher','readExamPhoto',{examId:exam.id,uid:'student1'})).status,400,'Read payloads cannot override the authenticated owner');
  assert.equal((await request('student1','readExamPhoto',{examId:exam.id},crypto.randomUUID(),'other-class')).status,403);
  assert.equal((await request('student2','exam',{...examPayload,photoUpload:undefined,attachment:exam.attachment},'forged-reference')).status,400);assert.equal(commits,beforeUpload+1);
  assert.equal((await request(null,'exam',examPayload,'anonymous-photo')).status,401);assert.equal(commits,beforeUpload+1);
  const editPayload={...examPayload,id:exam.id,version:exam.version,start:'12:00',photoUpload:{...photo,name:'replacement.jpg'}};
  assert.equal((await request('student1','exam',editPayload,'replacement')).status,200);
  const oldPhoto=decode({mapValue:{fields:docs.get(photoPrefix+exam.attachment.id)!.fields}});assert.equal(oldPhoto.deleted,true);assert.equal(oldPhoto.photo,undefined);
  assert.equal((await request('teacher','readExamPhoto',{examId:exam.id,expectedAttachmentId:exam.attachment.id})).status,400,'Export must reject a snapshot whose photo was replaced, even when size is unchanged');
  const replacement=await request('teacher','readExamPhoto',{examId:exam.id});assert.equal(replacement.status,200);assert.equal((await replacement.json() as any).name,'replacement.jpg');
  const now=Math.floor(Date.now()/1000);accounts.get('student1')!.validSince=String(now+60);
  assert.equal((await request('student1','readState')).status,401);
  assert.equal((await request('student1','readExamPhoto',{examId:exam.id})).status,401);
  accounts.get('student1')!.validSince='0';accounts.get('student1')!.disabled=true;
  assert.equal((await request('student1','readState')).status,401);
  const forbiddenOrigin=await worker.fetch(new Request('https://fixture-api.example/portal',{method:'POST',headers:{Origin:'https://untrusted.example'},body:'{}'}),env);
  assert.equal(forbiddenOrigin.status,403);
  assert.equal(decode({mapValue:{fields:docs.get(prefix+`classes/${classId}/private/state`)!.fields}}).members.length,3);
  databaseDown=true;
  const options=await worker.fetch(new Request('https://fixture-api.example/studentLoginOptions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({classId})}),env);
  assert.equal(options.status,503);assert.doesNotMatch(JSON.stringify(await options.json()),/Database|UNAVAILABLE/);
  const unavailableLogin=await worker.fetch(new Request('https://fixture-api.example/studentLogin',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({classId,studentNo:'01101',pin:'0000'})}),env);
  assert.equal(unavailableLogin.status,503,'An outage is not a 15-minute login lockout');
 }finally{globalThis.fetch=original;}
});
