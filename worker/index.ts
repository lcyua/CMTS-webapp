import {createRemoteJWKSet,jwtVerify,SignJWT} from 'jose';
import type {State,RecordData} from '../src/domain';
import {loginStudentNumbers} from '../src/login-options';
import {nextAttempt,RateLimitError} from '../src/login-rate';
import {accessToken,ServiceAccount,signingKey,Store,UpstreamError} from './store';
import {digest,pinPassword} from './credentials';
import {StateRepository,CommandRateLimitError,type HistoryTable,type ExecuteOptions} from './state-repository';
import {updatePushDevice,preparePushWrites,pushControlPath,dispatchPush} from './push';
import {sendOwnPushTest,PushTestError} from './push-test';
import {submitExam,readExamPhoto} from './exam-attachments';
import {changeStudentMembership} from './student-membership';
import {changeStudentPassword,changeOwnStudentPassword,studentCredential,verifyStudentPinV2,STUDENT_PIN_V2} from './student-password';
import {captureVerifiedStudentPin,revealStudentPin,StudentPinViewRateLimitError} from './student-pin-vault';
import {validateOwnStudentPasswordInput} from '../src/student-password';
import {submitQuizBatch} from './quiz-batch';
import {changeStudentAccess} from './student-access';
import {resetAllStudentPasswords} from './student-password-reset';
import {StudentSessionError} from './student-session';
interface Env {FIREBASE_PROJECT_ID:string;CLASS_ID:string;ALLOWED_ORIGINS:string;FIREBASE_WEB_API_KEY:string;FIREBASE_SERVICE_ACCOUNT:string;STUDENT_PIN_PEPPER:string;PUSH_ENABLED?:string;WEB_PUSH_VAPID_PUBLIC_KEY?:string}
function clientPushConfig(env:Env){const key=env.WEB_PUSH_VAPID_PUBLIC_KEY||'';const enabled=env.PUSH_ENABLED==='true'&&/^[A-Za-z0-9_-]{87}$/.test(key);return {enabled,vapidKey:enabled?key:'',defaultReceiving:true};}
class HttpError extends Error {constructor(readonly status:number,message:string){super(message);}}
const jwks=createRemoteJWKSet(new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'));
async function user(sa:ServiceAccount,project:string,uid:string){
 const r=await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${project}/accounts:lookup`,{method:'POST',headers:{Authorization:`Bearer ${await accessToken(sa)}`,'Content-Type':'application/json'},body:JSON.stringify({localId:[uid]})});
 if(!r.ok)throw new UpstreamError('Authentication unavailable',r.status);const body=await r.json() as any;const u=body.users?.[0];if(!u||u.disabled)throw new HttpError(401,'계정이 비활성화되었습니다.');return u;
}
/** Authentication checks use the existing account/IP budget for both login and self changes. */
async function beginPinAttempt(store:Store,id:string,req:Request,now:number){
 const gates=[`loginLimits/account_${id}`,`loginLimits/ip_${await digest(req.headers.get('CF-Connecting-IP')||'unknown')}`];
 try{
  const windows=await store.change(gates,old=>{const next=old.map((v,i)=>({...nextAttempt(v||undefined,now,i===0?5:50),expiresAt:new Date(now+86400000)}));return {values:next,result:next.map(v=>v.start)};});
  return {gates,windows};
 }catch(error){if(error instanceof RateLimitError)throw new HttpError(429,'PIN 확인 시도가 많습니다. 15분 뒤 다시 시도하세요.');throw new UpstreamError('Login availability check failed');}
}
async function finishPinAttempt(store:Store,{gates,windows}:{gates:string[];windows:number[]}){
 await store.change(gates,old=>({values:old.map((v,i)=>v?.start===windows[i]?{...v,count:Math.max(0,v.count-1)}:v),result:null}));
}
async function verifyLegacyPin(env:Env,account:RecordData,pin:string):Promise<boolean>{
 const password=await pinPassword(pin,env.STUDENT_PIN_PEPPER,account.salt);
 const check=await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${env.FIREBASE_WEB_API_KEY}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:account.authEmail,password,returnSecureToken:true})});
 if(check.status>=500||check.status===429)throw new UpstreamError('Authentication unavailable',check.status);
 const verified=await check.json() as {localId?:string};return check.ok&&verified.localId===account.uid;
}
export default {async fetch(req:Request,env:Env):Promise<Response>{
 const origin=req.headers.get('Origin');const allowed=env.ALLOWED_ORIGINS.split(',');
 const headers:Record<string,string>={'Content-Type':'application/json','Cache-Control':'no-store','Vary':'Origin'};
 if(origin&&!allowed.includes(origin))return new Response(null,{status:403});
 if(origin)headers['Access-Control-Allow-Origin']=origin;
 headers['Access-Control-Allow-Headers']='Authorization,Content-Type';headers['Access-Control-Allow-Methods']='POST,OPTIONS';
 const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(new URL(req.url).pathname==='/health')return json({ok:true,service:'wooriban-api',apiVersion:2,configured:!!env.FIREBASE_SERVICE_ACCOUNT&&!!env.STUDENT_PIN_PEPPER,features:{history:true,push:clientPushConfig(env).enabled,examPhotos:true,examCatalog:1,studentManagement:1,studentSelfPassword:1,pinView:1,shopPointModes:1,classManagement:1,quizBatch:1}});
 let stage='request';
 try{
  if(req.method!=='POST')throw new HttpError(405,'POST required');
  const route=new URL(req.url).pathname;if(!['/portal','/studentLogin','/studentLoginOptions','/pushDevice','/studentPassword','/studentPasswordSelf','/studentPin','/studentPasswordReset','/quizBatch'].includes(route))throw new HttpError(404,'Not found');
  // Bound streamed bodies too, even when Content-Length is missing or false.
  const reader=req.body?.getReader();let size=0;const chunks:Uint8Array[]=[];
  const bodyLimit=route==='/quizBatch'?600*1024:route==='/portal'?440*1024:65536;
  if(reader)while(true){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>bodyLimit){await reader.cancel();throw new HttpError(413,route==='/quizBatch'?'문제 데이터가 너무 큽니다. 파일을 나누어 다시 올려 주세요.':'입력이 너무 큽니다. 사진 크기를 줄인 뒤 다시 시도해 주세요.');}chunks.push(part.value);}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  let data:any;try{data=JSON.parse(new TextDecoder().decode(bytes));}catch{throw new HttpError(400,'요청 입력을 확인하세요.');}if(!data||typeof data!=='object'||Array.isArray(data))throw new HttpError(400,'요청 입력을 확인하세요.');if(data.classId!==env.CLASS_ID)throw new HttpError(403,'학급 접근 권한이 없습니다.');
  const sa=JSON.parse(env.FIREBASE_SERVICE_ACCOUNT) as ServiceAccount;if(sa.project_id!==env.FIREBASE_PROJECT_ID)throw Error('Server project mismatch');
  const store=new Store(env.FIREBASE_PROJECT_ID,()=>accessToken(sa)),statePath=`classes/${env.CLASS_ID}/private/state`;
  if(route==='/studentLoginOptions'){
   stage='loginOptions';
   const state=store.value(await store.get(statePath));return json({studentNumbers:loginStudentNumbers(state?.members||[])});
  }
  if(route==='/studentLogin'){
   stage='studentLogin';
   const {studentNo,pin}=data;if(typeof studentNo!=='string'||!/^\d{1,30}$/.test(studentNo)||typeof pin!=='string'||!/^\d{4}$/.test(pin))throw new HttpError(400,'학번과 4자리 비밀번호를 입력하세요.');
   const id=await digest(env.CLASS_ID+':'+studentNo),now=Date.now();
   const attempt=await beginPinAttempt(store,id,req,now);
   const accountPath=`classes/${env.CLASS_ID}/pinAccounts/${id}`;
   const account=store.value(await store.get(accountPath));
   const invalid=()=>new HttpError(401,'학번 또는 비밀번호가 일치하지 않습니다.');
   if(!account?.active)throw invalid();
   try{studentCredential(account,account.uid,studentNo);}catch{throw invalid();}
   if(account.scheme===STUDENT_PIN_V2){
    if(!await verifyStudentPinV2(pin,env.STUDENT_PIN_PEPPER,account))throw invalid();
    try{await user(sa,env.FIREBASE_PROJECT_ID,account.uid);}catch(error){if(error instanceof HttpError&&error.status===401)throw invalid();throw error;}
   }else{
    if(!await verifyLegacyPin(env,account,pin))throw invalid();
   }
   // Re-read both references after verification: a simultaneous reset/archive/rename
   // cannot mint an accepted session from a stale credential snapshot.
   const [stateDoc,latestDoc]=await store.getMany([statePath,accountPath]);
   const state=store.value(stateDoc),latest=store.value(latestDoc),member=state?.members.find((m:any)=>m.id===account.uid&&m.active&&m.deletedAt===undefined&&m.role==='student'&&m.studentNo===studentNo);
   if(!member||!latest?.active||latest.uid!==account.uid||latest.studentNo!==studentNo||latest.version!==account.version||latest.scheme!==account.scheme||latest.salt!==account.salt||latest.authEmail!==account.authEmail||latest.verifier!==account.verifier||latest.loginRevision!==account.loginRevision)throw invalid();
   if(account.scheme===STUDENT_PIN_V2&&member.loginRevision!==latest.loginRevision)throw invalid();
   if(data.capturePin===true)await captureVerifiedStudentPin(new StateRepository(store,env.CLASS_ID),latest,pin,env.STUDENT_PIN_PEPPER,now);
   await finishPinAttempt(store,attempt);
   const token=await new SignJWT({uid:account.uid,...(member.loginRevision?{claims:{loginRevision:member.loginRevision}}:{})}).setProtectedHeader({alg:'RS256'}).setIssuer(sa.client_email).setSubject(sa.client_email).setAudience('https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit').setIssuedAt().setExpirationTime('5m').sign(await signingKey(sa));
   return json({token});
  }
  stage='authentication';
  const bearer=req.headers.get('Authorization');if(!bearer?.startsWith('Bearer '))throw new HttpError(401,'로그인이 필요합니다.');
  let claims;try{claims=(await jwtVerify(bearer.slice(7),jwks,{issuer:`https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`,audience:env.FIREBASE_PROJECT_ID,algorithms:['RS256']})).payload;}catch{throw new HttpError(401,'다시 로그인하세요.');}
  if(!claims.sub)throw new HttpError(401,'다시 로그인하세요.');const uid=claims.sub,u=await user(sa,env.FIREBASE_PROJECT_ID,uid);
  if(Number(claims.auth_time||0)<Number(u.validSince||0))throw new HttpError(401,'다시 로그인하세요.');
  const repository=new StateRepository(store,env.CLASS_ID,{uid,loginRevision:claims.loginRevision});
  if(route==='/studentPassword'){
   stage='studentPassword';
   await changeStudentPassword(repository,uid,data.p,data.key,env.STUDENT_PIN_PEPPER);return json({ok:true});
  }
  if(route==='/quizBatch'){
   stage='quizBatch';
   await submitQuizBatch(repository,uid,data.p,data.key);return json({ok:true});
  }
  if(route==='/studentPasswordReset'){
   stage='studentPasswordReset';
   await resetAllStudentPasswords(repository,uid,data.p,data.key,env.STUDENT_PIN_PEPPER);return json({ok:true});
  }
  if(route==='/studentPasswordSelf'){
   stage='studentPasswordSelf';
   validateOwnStudentPasswordInput(data.p);
   const state=store.value(await store.get(statePath)) as State|null;
   if(!state)throw new HttpError(404,'학급이 설정되지 않았습니다.');
   const me=repository.authorizeMember(state,uid);
   if(me.role!=='student')throw new HttpError(400,'학생 계정으로 이용하세요.');
   const attempt=await beginPinAttempt(store,await digest(env.CLASS_ID+':'+me.studentNo),req,Date.now());
   await changeOwnStudentPassword(repository,uid,data.p,data.key,env.STUDENT_PIN_PEPPER,(account,pin)=>verifyLegacyPin(env,account,pin));
   await finishPinAttempt(store,attempt).catch(()=>{});
   return json({ok:true});
  }
  if(route==='/studentPin'){
   stage='studentPin';
   return json(await revealStudentPin(repository,uid,data.p,env.STUDENT_PIN_PEPPER));
  }
  if(route==='/pushDevice'){
   stage='pushDevice';
   const state=store.value(await store.get(statePath)) as State|null;if(!state)throw new HttpError(404,'학급이 설정되지 않았습니다.');
   if(data.action==='test')return json(await sendOwnPushTest(store,env.CLASS_ID,uid,state,data,()=>accessToken(sa),clientPushConfig(env).enabled,Date.now(),claims.loginRevision));
   return json(await updatePushDevice(store,env.CLASS_ID,uid,state,data,clientPushConfig(env).enabled,Date.now(),claims.loginRevision));
  }
  const {action,p={},key}=data;
  if(action==='readState'){
   stage='readState';
   const state=await repository.readState(uid);
   // Keep the previous deployed UI usable while Hosting and Worker releases roll forward.
   if(data.clientVersion!==2){
    const tables:HistoryTable[]=['events','attempts','inbox','requests','exams'];if(state.members.find(member=>member.id===uid)?.role==='teacher')tables.push('payouts');
    for(const table of tables){const page=await repository.listHistory(uid,table,null,50);const rows=new Map(state[table].map(row=>[row.id,row]));for(const row of page.records)rows.set(row.id,row);state[table]=[...rows.values()];}
    for(const row of [...state.requests,...state.exams])row.version??=1;
   }
   return json({...state,pushConfig:clientPushConfig(env)});
  }
  if(action==='readHistory'){
   stage='readHistory';
   if(!p||typeof p!=='object'||Array.isArray(p)||typeof p.table!=='string'||(p.cursor!==undefined&&typeof p.cursor!=='string')||(p.limit!==undefined&&typeof p.limit!=='number'))throw new HttpError(400,'기록 조회 입력을 확인하세요.');
   return json(await repository.listHistory(uid,p.table as HistoryTable,p.cursor,p.limit??25));
  }
  if(action==='readExamPhoto'){
   stage='readExamPhoto';
   if(!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).some(field=>!['examId','expectedAttachmentId'].includes(field)))throw new HttpError(400,'사진 조회 입력을 확인하세요.');
   return json(await readExamPhoto(repository,uid,p.examId,p.expectedAttachmentId));
  }
  if(typeof key!=='string'||!/^[-a-zA-Z0-9_]{1,120}$/.test(key)||!p||typeof p!=='object'||Array.isArray(p))throw new HttpError(400,'요청 입력을 확인하세요.');
  const pushEnabled=clientPushConfig(env).enabled;
  stage='command';
  const options:ExecuteOptions=pushEnabled?{extraPaths:[pushControlPath(env.CLASS_ID)],plan:async({before,after,docs,now,writeCapacity})=>preparePushWrites(store,env.CLASS_ID,new Set(before.inbox.map(n=>n.id)),after,docs.get(pushControlPath(env.CLASS_ID))||null,now,writeCapacity)}:{};
  if(action==='quizBatch')throw new HttpError(400,'문제 일괄 등록은 전용 파일 업로드 화면을 이용하세요.');
  if(action==='memberPassword'||action==='memberPasswordSelf'||action==='memberPasswordsReset'||action==='memberAccess')throw new HttpError(400,'비밀번호 변경은 전용 입력 화면을 이용하세요.');
  if(action==='member')await changeStudentAccess(repository,uid,p,key,Date.now(),options);
  else if(action==='memberDelete'||action==='memberRestore')await changeStudentMembership(repository,uid,action,p,key,Date.now(),options);
  else if(action==='exam')await submitExam(repository,uid,p,key,Date.now(),options);
  else await repository.execute(uid,action,p,key,Date.now(),options);
  return json({ok:true});
 }catch(e){const status=e instanceof HttpError||e instanceof PushTestError||e instanceof StudentSessionError||e instanceof StudentPinViewRateLimitError?e.status:e instanceof CommandRateLimitError?429:e instanceof UpstreamError||e instanceof TypeError?503:400;if(status>=500)console.error('request_failed',{stage,type:e instanceof TypeError?'TypeError':e instanceof UpstreamError?'UpstreamError':'ServerError',...(e instanceof UpstreamError?{upstreamStatus:e.upstreamStatus,upstreamCode:typeof e.upstreamCode==='string'&&/^[A-Z_]{1,40}$/.test(e.upstreamCode)?e.upstreamCode:undefined}:{})});return json({error:e instanceof PushTestError?e.message:status>=500?'서버 연결을 확인한 뒤 다시 시도하세요.':e instanceof Error?e.message:'처리 실패',...(e instanceof PushTestError?{code:e.code}:{})},status);}
},async scheduled(_event:unknown,env:Env,ctx:{waitUntil(promise:Promise<unknown>):void}){
 if(!clientPushConfig(env).enabled)return;
 ctx.waitUntil((async()=>{const sa=JSON.parse(env.FIREBASE_SERVICE_ACCOUNT) as ServiceAccount;if(sa.project_id!==env.FIREBASE_PROJECT_ID)throw new UpstreamError('Server project mismatch');const store=new Store(env.FIREBASE_PROJECT_ID,()=>accessToken(sa));await dispatchPush(store,env.CLASS_ID,()=>accessToken(sa),{enabled:true,maxJobs:1,isUserActive:async uid=>{try{await user(sa,env.FIREBASE_PROJECT_ID,uid);return true;}catch(e){if(e instanceof HttpError&&e.status===401)return false;throw e;}}});})());
}};
