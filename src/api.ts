import {initializeApp} from 'firebase/app';
import {getAuth,browserLocalPersistence,onAuthStateChanged,inMemoryPersistence,setPersistence,signInWithCustomToken,signInWithEmailAndPassword,signInWithPopup,GoogleAuthProvider,signOut,connectAuthEmulator} from 'firebase/auth';
import {getFunctions,httpsCallable,connectFunctionsEmulator} from 'firebase/functions';
import {loadDemoSession,saveDemoSession,clearDemoSession} from './session';
import {State,command,visible} from './domain';import {seed} from './seed';
import {createPushClient} from './push';
import type {HistoryPage,HistoryTable} from './history';
import {validateStudentPasswordInput} from './student-password';
import {clearRejectedSession} from './session-expiry';
import {validateExamPhoto,type PhotoUpload,type ExamAttachment} from './exam-photo';
const env={env:import.meta.env};export const live=!!env.env.VITE_FIREBASE_PROJECT_ID;
let demo=seed();export let currentUid='';
const demoPinVerifiers=new Map<string,string>();
const demoSecret=Array.from(crypto.getRandomValues(new Uint8Array(32)),byte=>byte.toString(16).padStart(2,'0')).join('');
async function demoDigest(value:unknown){const result=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([demoSecret,value])));return Array.from(new Uint8Array(result),byte=>byte.toString(16).padStart(2,'0')).join('');}
const demoExamPhotos=new Map<string,{uid:string;examId:string;photo:PhotoUpload}>();
const demoListeners=new Set<()=>void>();
function setDemoUser(uid:string,remember:boolean){saveDemoSession(uid,remember);currentUid=uid;demoListeners.forEach(f=>f());}
const app=live?initializeApp({apiKey:env.env.VITE_FIREBASE_API_KEY,authDomain:env.env.VITE_FIREBASE_AUTH_DOMAIN,projectId:env.env.VITE_FIREBASE_PROJECT_ID,appId:env.env.VITE_FIREBASE_APP_ID,storageBucket:env.env.VITE_FIREBASE_STORAGE_BUCKET,messagingSenderId:env.env.VITE_FIREBASE_MESSAGING_SENDER_ID}):null;
const auth=app?getAuth(app):null;const fn=app?getFunctions(app,'asia-northeast3'):null;
if(auth&&fn&&env.env.VITE_USE_EMULATORS==='true'){connectAuthEmulator(auth,'http://127.0.0.1:9099');connectFunctionsEmulator(fn,'127.0.0.1',5001);}
export const classId=env.env.VITE_CLASS_ID||'2027-1-11';
export const push=createPushClient(app,input=>invoke('pushDevice',{classId,...input}),env.env.VITE_FIREBASE_VAPID_KEY||'',env.env.VITE_ENABLE_PUSH==='true');
async function invoke<T=any>(name:string,data:object):Promise<{data:T}>{
 const base=env.env.VITE_API_BASE;
 if(!base){if(!fn)throw Error('서버 연결 설정이 없습니다.');return await httpsCallable<object,T>(fn,name)(data);}
 if(!/^https:\/\//.test(base))throw Error('안전한 서버 주소가 필요합니다.');
 const headers:Record<string,string>={'Content-Type':'application/json'};
 const requestingUser=auth?.currentUser||null,requestingToken=requestingUser?await requestingUser.getIdToken():undefined;
 if(requestingToken)headers.Authorization=`Bearer ${requestingToken}`;
 const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),20000);
 try{
  let response:Response;
  try{response=await fetch(`${base.replace(/\/$/,'')}/${name}`,{method:'POST',headers,body:JSON.stringify(data),signal:controller.signal});}catch{throw Error('서버에 연결하지 못했습니다. 연결 상태를 확인한 뒤 다시 시도해 주세요.');}
  const result=await response.json().catch(()=>null);
  if(response.status===401&&['portal','pushDevice','studentPassword'].includes(name)){
   await clearRejectedSession(requestingUser,requestingToken,{currentUser:()=>auth?.currentUser||null,currentToken:user=>user.getIdToken(),pause:()=>push.pause(),signOut:()=>auth?signOut(auth):Promise.resolve()});
   if(!auth?.currentUser)currentUid='';
  }
  if(!response.ok)throw Error(typeof result?.error==='string'?result.error:'서버 요청에 실패했습니다. 잠시 뒤 다시 시도해 주세요.');
  if(result===null)throw Error('서버 응답을 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
  return {data:result as T};
 }finally{clearTimeout(timeout);}
}
export async function login(id:string,pw:string,google=false,remember=false){if(auth){if(auth.currentUser)await push.cleanup().catch(()=>{});await setPersistence(auth,remember?browserLocalPersistence:inMemoryPersistence);const r=google?await signInWithPopup(auth,new GoogleAuthProvider()):await signInWithEmailAndPassword(auth,id,pw);currentUid=r.user.uid;}else setDemoUser(id,remember);return refresh();}
export async function refresh():Promise<State>{
 if(!fn)return visible(demo,currentUid);
 const requestingUid=auth?.currentUser?.uid;
 const read=()=>invoke<State&{pushConfig?:{enabled:boolean;vapidKey:string}}>('portal',{classId,action:'readState',clientVersion:2});
 let state=(await read()).data;
 let member=state.members.find(member=>member.id===requestingUid);
 // Apply the previously requested catalog once through an authenticated teacher command.
 if(member?.role==='teacher'&&state.settings.find(setting=>setting.id==='class')?.examCatalogRevision!==1){
  if(auth?.currentUser?.uid!==requestingUid)throw Error('로그인 상태가 바뀌었습니다. 다시 시도해 주세요.');
  await invoke('portal',{classId,action:'examCatalog',p:{},key:crypto.randomUUID()});
  state=(await read()).data;member=state.members.find(member=>member.id===requestingUid);
 }
 if(auth?.currentUser?.uid!==requestingUid)throw Error('로그인 상태가 바뀌었습니다. 다시 시도해 주세요.');
 push.configure(state.pushConfig||{enabled:false,vapidKey:''});void push.sync(Boolean(member?.active)&&member?.notifications?.enabled!==false);return state;
}
export async function send(action:string,p:Record<string,any>,key=crypto.randomUUID()){
 if(!navigator.onLine)throw Error('오프라인에서는 제출할 수 없습니다.');
 if(fn)await invoke('portal',{classId,action,p,key});
 else{
  const source=demo,actor=currentUid,next=structuredClone(source);let payload=p,attachment:ExamAttachment|undefined;
  if(action==='memberPassword')throw Error('비밀번호 변경은 전용 입력 화면을 이용하세요.');
  if(action==='memberDelete'||action==='memberRestore'){
   if(Object.hasOwn(p,'loginRevision'))throw Error('학생 상태 변경 입력을 확인하세요.');
   payload={...p,loginRevision:await demoDigest([actor,action,key,p])};
  }
  if(action==='exam'){
   if(p.attachment!==undefined)throw Error('사진은 파일 선택으로 첨부해 주세요.');
   const {photoUpload,...fields}=p;payload=fields;
   if(photoUpload!==undefined){
    validateExamPhoto(photoUpload);
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([actor,key,photoUpload])));
    const id=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
    attachment={id,name:photoUpload.name,contentType:photoUpload.contentType,size:photoUpload.size};payload={...fields,attachment};
   }
  }
  if(currentUid!==actor||demo!==source)throw Error('로그인 상태나 신청 기록이 바뀌었습니다. 새로고침한 뒤 다시 시도해 주세요.');
  const previousAttachment=action==='exam'&&p.id?source.exams.find(exam=>exam.id===p.id)?.attachment?.id:undefined;
  command(next,actor,action,payload,key);
  if(attachment){
   const exam=next.exams.find(exam=>exam.uid===actor&&exam.attachment?.id===attachment.id);
   if(!exam)throw Error('사진을 연결할 신청을 찾지 못했습니다.');
   demoExamPhotos.set(attachment.id,{uid:actor,examId:exam.id,photo:structuredClone(p.photoUpload)});
   if(previousAttachment&&previousAttachment!==attachment.id)demoExamPhotos.delete(previousAttachment);
  }
  demo=next;
 }
 if(action==='preferences'&&p.enabled===false)await push.disableAll().catch(()=>{});return refresh();
}

/** Only the teacher-entered replacement PIN is sent; existing PINs are never retrieved. */
export async function changeStudentPassword(p:unknown,key:string=crypto.randomUUID()):Promise<State>{
 validateStudentPasswordInput(p);if(!navigator.onLine)throw Error('오프라인에서는 제출할 수 없습니다.');
 if(fn)await invoke('studentPassword',{classId,p,key});
 else{
  const actor=currentUid,source=demo,next=structuredClone(source);
  const loginRevision=await demoDigest(['password-change',actor,key,p]),verifier=await demoDigest(['pin',p.uid,p.newPin]);
  if(currentUid!==actor||demo!==source)throw Error('로그인 상태나 학생정보가 바뀌었습니다. 다시 시도해 주세요.');
  command(next,actor,'memberPassword',{uid:p.uid,version:p.version,previousStudentNo:p.previousStudentNo,loginRevision},key);
  demoPinVerifiers.set(p.uid,verifier);demo=next;
 }
 return refresh();
}

/** Photos are fetched explicitly with the current session, never as public URLs. */
export async function getExamPhoto(examId:string,expectedAttachmentId?:string):Promise<PhotoUpload>{
 const requestingUid=currentUid;if(!requestingUid)throw Error('로그인이 필요합니다.');
 let photo:PhotoUpload;
 if(fn){const response=await invoke<PhotoUpload>('portal',{classId,action:'readExamPhoto',p:{examId,...(expectedAttachmentId?{expectedAttachmentId}:{})}});photo=response.data;}
 else{
  const state=visible(demo,requestingUid),exam=state.exams.find(exam=>exam.id===examId),saved=exam?.attachment?demoExamPhotos.get(exam.attachment.id):undefined;
  if(!exam||!saved||saved.examId!==exam.id||saved.uid!==exam.uid||expectedAttachmentId&&exam.attachment?.id!==expectedAttachmentId)throw Error('사진을 불러올 수 없습니다.');
  photo=structuredClone(saved.photo);
 }
 if(currentUid!==requestingUid)throw Error('로그인 상태가 바뀌었습니다. 다시 시도해 주세요.');
 validateExamPhoto(photo);return photo;
}
export async function logout(){await push.cleanup().catch(()=>{});if(auth)await signOut(auth);clearDemoSession();currentUid='';demoListeners.forEach(f=>f());}

export async function loginStudent(studentNo:string,pin:string,remember=false):Promise<State>{
 if(!/^\d{1,30}$/.test(studentNo)||!/^\d{4}$/.test(pin))throw Error('학번과 4자리 숫자 비밀번호를 입력하세요.');
 if(!auth||!fn){const source=demo,student=source.members.find(m=>m.role==='student'&&m.active&&m.deletedAt===undefined&&m.studentNo===studentNo);if(!student)throw Error('데모 학번과 비밀번호를 확인하세요.');const verifier=demoPinVerifiers.get(student.id),matches=verifier?await demoDigest(['pin',student.id,pin])===verifier:pin==='2468';if(!matches||demo!==source)throw Error('데모 학번과 비밀번호를 확인하세요.');setDemoUser(student.id,remember);return refresh();}
 if(auth.currentUser)await push.cleanup().catch(()=>{});
 await setPersistence(auth,remember?browserLocalPersistence:inMemoryPersistence);
 const response=await invoke<{token:string}>('studentLogin',{classId,studentNo,pin});
 const user=await signInWithCustomToken(auth,response.data.token);currentUid=user.user.uid;return refresh();
}

export function observeSession(onState:(s:State|null)=>void,onError:(e:unknown)=>void){
 let sequence=0,active=true;
 async function restore(uid:string|null){const generation=++sequence;currentUid=uid||'';if(!uid){void push.pause();onState(null);return;}try{const state=await refresh();if(active&&sequence===generation)onState(state);}catch(e){if(active&&sequence===generation){currentUid='';void push.pause();onState(null);onError(e);}}}
 if(auth){const stop=onAuthStateChanged(auth,u=>{void restore(u?.uid||null);},e=>{if(active){currentUid='';onState(null);onError(e);}});return()=>{active=false;sequence++;stop();};}
 const listener=()=>{void restore(currentUid||null);};demoListeners.add(listener);
 const changed=(e:StorageEvent)=>{if(e.key==='wooriban.demo-session'||e.key===null)void restore(loadDemoSession());};window.addEventListener('storage',changed);
 void restore(loadDemoSession());
 return()=>{active=false;sequence++;demoListeners.delete(listener);window.removeEventListener('storage',changed);};
}

export async function getLoginStudentNumbers():Promise<string[]>{
 if(fn){const response=await invoke<{studentNumbers:string[]}>('studentLoginOptions',{classId});return response.data.studentNumbers;}
 return demo.members.filter(m=>m.role==='student'&&m.active).map(m=>String(m.studentNo)).sort();
}

export async function getHistory(table:HistoryTable,cursor?:string|null):Promise<HistoryPage>{
 if(fn){const response=await invoke<HistoryPage>('portal',{classId,action:'readHistory',p:{table,...(cursor?{cursor}:{}),limit:25}});return response.data;}
 const state=visible(demo,currentUid),teacher=state.members.find(member=>member.id===currentUid)?.role==='teacher';
 if(!teacher&&['audits','payouts','lots','quizzes'].includes(table))throw Error('기록 조회 권한이 없습니다.');
 const rows=state[table].filter(row=>table!=='notices'||teacher||row.active).slice().sort((a,b)=>(b.at||b.acquiredAt||b.createdAt||0)-(a.at||a.acquiredAt||a.createdAt||0)||b.id.localeCompare(a.id));
 const offset=cursor&&/^demo:\d+$/.test(cursor)?Number(cursor.slice(5)):0;
 return {records:rows.slice(offset,offset+25),nextCursor:offset+25<rows.length?`demo:${offset+25}`:null,legacyRemaining:0};
}
