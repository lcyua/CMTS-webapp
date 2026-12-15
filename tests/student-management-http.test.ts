import test from 'node:test';
import assert from 'node:assert/strict';
import {decodeJwt,exportJWK,exportPKCS8,generateKeyPair,SignJWT} from 'jose';
import worker from '../worker/index';
import {decode,encode} from '../worker/store';
import {digest,pinPassword} from '../worker/credentials';
import {HISTORY_TABLES} from '../worker/state-repository';
import {seed} from '../src/seed';
import {syntheticPhoto} from './helpers/exam-photo-fixture';

/** All identities, credentials, JWT keys and database requests here are synthetic. */
test('student management HTTP keeps credential changes private, revokes old sessions and preserves untouched logins',async()=>{
 const original=globalThis.fetch;
 const {privateKey,publicKey}=await generateKeyPair('RS256',{extractable:true});
 const jwk={...await exportJWK(publicKey),kid:'student-management-fixture',alg:'RS256',use:'sig'};
 const project='demo-student-management',classId='fixture-class',origin='https://fixture.example';
 const prefix=`projects/${project}/databases/(default)/documents/`,statePath=`classes/${classId}/private/state`;
 type Doc={fields:any;updateTime:string};
 const docs=new Map<string,Doc>(),reads:string[]=[];let version=0,commits=0,passwordCalls=0,lookups=0;
 let authLookupHook:((uid:string)=>void)|undefined;
 const set=(path:string,value:unknown)=>docs.set(prefix+path,{fields:encode(value).mapValue.fields,updateTime:String(++version)});
 const get=(path:string)=>{const document=docs.get(prefix+path);return document?decode({mapValue:{fields:document.fields}}):null;};
 const main=()=>get(statePath);
 const state=seed();for(const table of HISTORY_TABLES)state[table]=[];
 state.members.push(...['3','4'].map(number=>({id:'student'+number,studentNo:'0110'+number,name:'가상 학생 '+number,role:'student',active:true,delegations:[]})));
 set(statePath,state);
 const pepper='synthetic-only-pepper-'.repeat(3);
 const pinPaths=new Map<string,string>(),authPasswords=new Map<string,{uid:string;password:string}>();
 for(const [uid,number,salt,pin] of [['student1','01101','a'.repeat(32),'2468'],['student2','01102','b'.repeat(32),'1357'],['student3','01103','c'.repeat(32),'0246'],['student4','01104','d'.repeat(32),'0258']]){
  const path=`classes/${classId}/pinAccounts/${await digest(classId+':'+number)}`;pinPaths.set(uid,path);
  const email=uid+'@students.wooriban-2027.invalid';
  set(path,{uid,studentNo:number,active:true,scheme:'firebase-password-v1',salt,authEmail:email,version:1,createdAt:100});
  authPasswords.set(email,{uid,password:await pinPassword(pin,pepper,salt)});
 }
 const authUsers=new Map(['teacher','student1','student2','student3','student4','outsider'].map(uid=>[uid,{localId:uid,validSince:'0',disabled:false}]));
 globalThis.fetch=async(input,init)=>{
  const url=String(input);
  if(url==='https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')return Response.json({keys:[jwk]});
  if(url==='https://oauth2.googleapis.com/token')return Response.json({access_token:'synthetic-oauth',expires_in:3600});
  if(url===`https://identitytoolkit.googleapis.com/v1/projects/${project}/accounts:lookup`){
   lookups++;const uid=JSON.parse(String(init?.body)).localId[0];authLookupHook?.(uid);
   return Response.json({users:authUsers.has(uid)?[authUsers.get(uid)]:[]});
  }
  if(url===`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=synthetic-public-key`){
   passwordCalls++;const body=JSON.parse(String(init?.body)),account=authPasswords.get(body.email),user=account&&authUsers.get(account.uid);
   return account&&user&&!user.disabled&&account.password===body.password?Response.json({localId:account.uid}):Response.json({error:{message:'INVALID_LOGIN_CREDENTIALS'}},{status:400});
  }
  if(url.startsWith('https://firestore.googleapis.com/')){
   if(url.endsWith(':runQuery')){
    const q=JSON.parse(String(init?.body)).structuredQuery,parent=url.slice(url.indexOf('projects/'),-':runQuery'.length),collection=`${parent}/${q.from[0].collectionId}/`;
    let rows=[...docs.entries()].filter(([name])=>name.startsWith(collection)&&!name.slice(collection.length).includes('/')).map(([name,doc])=>({name,...doc}));
    const field=(doc:typeof rows[number],path:string):any=>path==='__name__'?doc.name:path.split('.').reduce((value:any,key)=>value?.[key],decode({mapValue:{fields:doc.fields}}));
    if(q.where){const f=q.where.fieldFilter,value=decode(f.value);rows=rows.filter(doc=>{const actual=field(doc,f.field.fieldPath);return f.op==='EQUAL'?actual===value:f.op==='GREATER_THAN_OR_EQUAL'?actual>=value:f.op==='GREATER_THAN'?actual>value:f.op==='IN'?value.includes(actual):false;});}
    rows.sort((a,b)=>{for(const order of q.orderBy){const av=field(a,order.field.fieldPath),bv=field(b,order.field.fieldPath);if(av===bv)continue;const sign=av>bv?1:-1;return order.direction==='DESCENDING'?-sign:sign;}return 0;});
    if(q.startAt){const values=q.startAt.values.map((value:any)=>'referenceValue'in value?value.referenceValue:decode(value));rows=rows.filter(doc=>{for(let i=0;i<q.orderBy.length;i++){const actual=field(doc,q.orderBy[i].field.fieldPath);if(actual===values[i])continue;return q.orderBy[i].direction==='DESCENDING'?actual<values[i]:actual>values[i];}return false;});}
    return Response.json(rows.slice(0,q.limit).map(document=>({document})));
   }
   if(url.endsWith(':batchGet')){
    const {documents}=JSON.parse(String(init?.body));reads.push(...documents);
    return Response.json(documents.map((name:string)=>{const doc=docs.get(name);return doc?{found:{name,...doc}}:{missing:name};}).reverse());
   }
   if(url.endsWith(':commit')){
    const {writes}=JSON.parse(String(init?.body));
    for(const write of writes){const name=write.update?.name||write.verify||write.delete,previous=docs.get(name),condition=write.currentDocument;if(condition&&(condition.exists===false?!!previous:condition.updateTime&&condition.updateTime!==previous?.updateTime))return Response.json({error:{status:'FAILED_PRECONDITION'}},{status:400});}
    for(const write of writes){if(write.verify)continue;const name=write.update?.name||write.delete;if(write.delete)docs.delete(name);else docs.set(name,{fields:write.update.fields,updateTime:String(++version)});}commits++;return Response.json({});
   }
   const name=url.slice(url.indexOf('projects/'));reads.push(name);const doc=docs.get(name);return doc?Response.json({name,...doc}):Response.json({},{status:404});
  }
  throw Error('Fixture refuses unexpected service request: '+url.split('?')[0]);
 };
 const env={FIREBASE_PROJECT_ID:project,CLASS_ID:classId,ALLOWED_ORIGINS:origin,FIREBASE_WEB_API_KEY:'synthetic-public-key',FIREBASE_SERVICE_ACCOUNT:JSON.stringify({project_id:project,client_email:'synthetic@example.invalid',private_key:await exportPKCS8(privateKey)}),STUDENT_PIN_PEPPER:pepper,PUSH_ENABLED:'true',WEB_PUSH_VAPID_PUBLIC_KEY:'B'+'A'.repeat(86)};
 const token=async(uid:string,loginRevision?:string,authTime=Math.floor(Date.now()/1000))=>new SignJWT({auth_time:authTime,...(loginRevision?{loginRevision}:{})}).setProtectedHeader({alg:'RS256',kid:jwk.kid}).setIssuer(`https://securetoken.google.com/${project}`).setAudience(project).setSubject(uid).setIssuedAt().setExpirationTime('5m').sign(privateKey);
 async function request(route:string,uid:string|null,body:Record<string,unknown>,revision?:string){
  const headers:Record<string,string>={'Content-Type':'application/json',Origin:origin};if(uid)headers.Authorization='Bearer '+await token(uid,revision);
  return worker.fetch(new Request('https://synthetic-api.example/'+route,{method:'POST',headers,body:JSON.stringify({classId,...body})}),env);
 }
 const portal=(uid:string|null,action:string,p:object={},revision?:string,key:string=crypto.randomUUID())=>request('portal',uid,{action,p,key,clientVersion:2},revision);
 const login=(studentNo:string,pin:string,capturePin=false)=>request('studentLogin',null,{studentNo,pin,...(capturePin?{capturePin:true}:{})});
 const snapshot=(uid:string)=>{const member=main().members.find((member:any)=>member.id===uid);return {uid,version:member.profileVersion??1,previousStudentNo:member.studentNo};};
 const reveal=(uid:string|null,target:string,revision?:string,p=snapshot(target))=>request('studentPin',uid,{p},revision);
 const ownPassword=(uid:string|null,currentPin:string,newPin:string,revision?:string,key:string=crypto.randomUUID())=>request('studentPasswordSelf',uid,{p:{currentPin,newPin},key},revision);
 const pinReads=()=>reads.filter(path=>path.includes('/pinAccounts/')).length;
 const resetPayload={uid:'student1',version:1,previousStudentNo:'01101',newPin:'8652'};
 const deviceId='11111111-2222-4333-8444-555555555555';
 try{
  // Rejected changes are checked before reading any private credential document.
  let before=commits,privateReads=pinReads();
  assert.equal((await request('studentPassword',null,{p:resetPayload,key:'anonymous-reset'})).status,401);
  assert.equal((await request('studentPassword','student2',{p:resetPayload,key:'self-reset'})).status,400);
  const malformed=await request('studentPassword','teacher',{p:{...resetPayload,newPin:'12345'},key:'invalid-reset'});assert.equal(malformed.status,400);assert.doesNotMatch(JSON.stringify(await malformed.json()),/12345|newPin/);
  assert.equal((await portal('teacher','memberPassword',{uid:'student1',version:1,previousStudentNo:'01101',loginRevision:'a'.repeat(64)},undefined,'direct-internal')).status,400);
  assert.equal((await portal('teacher','memberDelete',{uid:'student1',version:1,previousStudentNo:'01101',loginRevision:'a'.repeat(64)},undefined,'forged-membership')).status,400);
  assert.equal((await portal('teacher','memberAccess',{uid:'student2',active:false,delegations:[],loginRevision:'a'.repeat(64)},undefined,'direct-internal-access')).status,400);
  assert.equal((await portal('teacher','member',{uid:'student2',active:false,delegations:[],loginRevision:'a'.repeat(64)},undefined,'forged-member-access')).status,400);
  assert.equal(commits,before);assert.equal(pinReads(),privateReads);

  // PIN reveal is explicit and teacher-only, including for students without a saved vault yet.
  assert.equal((await reveal(null,'student1')).status,401);
  assert.equal((await reveal('student2','student1')).status,400);
  const unavailable=await reveal('teacher','student1');assert.equal(unavailable.status,200);assert.equal(unavailable.headers.get('Cache-Control'),'no-store');assert.deepEqual(await unavailable.json(),{available:false});
  assert.equal((await ownPassword(null,'2468','6813')).status,401);
  assert.equal((await ownPassword('teacher','2468','6813')).status,400);
  assert.equal((await portal('student3','memberPasswordSelf',{...snapshot('student3'),loginRevision:'a'.repeat(64)},undefined,'direct-own-internal')).status,400);

  // Existing students retain their original verification path until individually changed.
  const legacyLogin=await login('01101','2468');assert.equal(legacyLogin.status,200);assert.equal(decodeJwt((await legacyLogin.json() as any).token).claims,undefined);
  assert.equal(passwordCalls,1);
  const oldOther=structuredClone(get(pinPaths.get('student2')!));
  const photo=syntheticPhoto();assert.equal((await portal('student1','exam',{typeId:'electrical-technician',date:'2099-01-01',start:'10:00',periodStart:1,periodEnd:3,photoUpload:photo},undefined,'before-reset-exam')).status,200);
  const oldState:any=await(await portal('student1','readState')).json(),exam=oldState.exams[0];assert.ok(exam?.attachment);
  const registryPath=`classes/${classId}/pushUsers/${await digest('student1')}`;
  set(registryPath,{devices:[{deviceId,token:'synthetic-device-token-'.repeat(3),createdAt:100,lastSeenAt:Date.now()}],updatedAt:100});

  before=commits;
  const reset=await request('studentPassword','teacher',{p:resetPayload,key:'teacher-reset'});assert.equal(reset.status,200,JSON.stringify(await reset.clone().json()));assert.deepEqual(await reset.json(),{ok:true});assert.equal(commits,before+1,'PIN verifier, class revision and device purge share one commit');
  const changed=get(pinPaths.get('student1')!),student=main().members.find((member:any)=>member.id==='student1');
  assert.equal(changed.scheme,'pin-hmac-v2');assert.equal(changed.loginRevision,student.loginRevision);assert.match(changed.loginRevision,/^[a-f0-9]{64}$/);assert.equal(student.profileVersion,2);assert.equal(changed.uid,'student1');assert.deepEqual(get(registryPath).devices,[]);assert.deepEqual(get(pinPaths.get('student2')!),oldOther);
  assert.equal((await request('studentPassword','teacher',{p:resetPayload,key:'teacher-reset'})).status,200);assert.equal(commits,before+1);
  assert.equal((await request('studentPassword','teacher',{p:{...resetPayload,newPin:'9753'},key:'teacher-reset'})).status,400);assert.equal(commits,before+1);
  const teacherView=await reveal('teacher','student1');assert.equal(teacherView.status,200);assert.deepEqual(await teacherView.json(),{available:true,pin:'8652'});
  assert.equal((await reveal('teacher','student1',undefined,{uid:'student1',version:1,previousStudentNo:'01101'})).status,400,'Stale profile snapshots cannot reveal credentials');
  for(const [name,document] of docs){
   if(name.includes('/pinAccounts/'))continue;
   const serialized=JSON.stringify(decode({mapValue:{fields:document.fields}}));
   assert.doesNotMatch(serialized,/"newPin"|"8652"|"9753"|"verifier"|"salt"|synthetic-only-pepper/,'Secret-free state/audit/receipt: '+name);
  }

  // Neither old app sessions nor old PINs can regain the changed student's access.
  for(const [action,p] of [['readState',{}],['readHistory',{table:'exams',limit:25}],['readExamPhoto',{examId:exam.id}]] as const){const response=await portal('student1',action,p);assert.equal(response.status,401,action);assert.equal(response.headers.get('Cache-Control'),'no-store');}
  assert.equal((await request('pushDevice','student1',{action:'register',deviceId,token:'synthetic-new-device-token-'.repeat(3)})).status,401);
  const beforeV2Passwords=passwordCalls,beforeV2Lookups=lookups;
  assert.equal((await login('01101','2468')).status,401);assert.equal(passwordCalls,beforeV2Passwords);
  const updatedLogin=await login('01101','8652');assert.equal(updatedLogin.status,200);const newCustom=decodeJwt((await updatedLogin.json() as any).token),revision=(newCustom.claims as any).loginRevision;assert.equal(revision,student.loginRevision);assert.equal(passwordCalls,beforeV2Passwords);assert.ok(lookups>beforeV2Lookups);
  assert.equal((await portal('student1','readState',{},revision)).status,200);assert.equal((await portal('student1','readHistory',{table:'exams',limit:25},revision)).status,200);
  const readPhoto=await portal('student1','readExamPhoto',{examId:exam.id,expectedAttachmentId:exam.attachment.id},revision);assert.equal(readPhoto.status,200);assert.deepEqual(await readPhoto.json(),photo);
  assert.equal((await request('pushDevice','student1',{action:'register',deviceId,token:'synthetic-fresh-device-token-'.repeat(3)},revision)).status,200);

  authUsers.get('student1')!.disabled=true;assert.equal((await login('01101','8652')).status,401);authUsers.get('student1')!.disabled=false;
  assert.equal(passwordCalls,beforeV2Passwords,'V2 never calls password update or signInWithPassword');

  // A simultaneous credential reset during Auth lookup invalidates a prior verifier snapshot.
  authLookupHook=uid=>{if(uid!=='student1')return;authLookupHook=undefined;const value=main(),member=value.members.find((item:any)=>item.id===uid);member.loginRevision='e'.repeat(64);set(statePath,value);set(pinPaths.get(uid)!,{...get(pinPaths.get(uid)!),version:changed.version+1,loginRevision:member.loginRevision});};
  assert.equal((await login('01101','8652')).status,401,'Fresh class/account references must agree after verification');

  // Archiving/restoring an untouched legacy student reuses their account and adds a session revision.
  const beforeStudent2Passwords=passwordCalls;
  assert.equal((await login('01102','1357')).status,200);assert.equal(passwordCalls,beforeStudent2Passwords+1);
  const archive={uid:'student2',version:1,previousStudentNo:'01102'};
  assert.equal((await portal('teacher','memberDelete',archive,undefined,'delete-legacy')).status,200);assert.equal((await login('01102','1357')).status,401);
  assert.equal((await portal('teacher','memberRestore',{...archive,version:2},undefined,'restore-legacy')).status,200);
  const restored=await login('01102','1357');assert.equal(restored.status,200);const restoredClaims=decodeJwt((await restored.json() as any).token).claims as any;
  assert.equal(restoredClaims.loginRevision,main().members.find((member:any)=>member.id==='student2').loginRevision);assert.equal(get(pinPaths.get('student2')!).scheme,'firebase-password-v1');assert.equal(get(pinPaths.get('student2')!).salt,oldOther.salt);
  assert.equal((await portal('student2','readState')).status,401);assert.equal((await portal('student2','readState',{},restoredClaims.loginRevision)).status,200);
  authUsers.get('student2')!.validSince=String(Math.floor(Date.now()/1000)+60);assert.equal((await portal('student2','readState',{},restoredClaims.loginRevision)).status,401,'Firebase revocation still applies in addition to application revisions');

  // Old clients and rejected PINs do not capture existing credentials. A verified,
  // explicitly informed login makes the unchanged current PIN teacher-viewable.
  const legacyThree=structuredClone(get(pinPaths.get('student3')!)),legacyFour=structuredClone(get(pinPaths.get('student4')!));
  assert.deepEqual(await(await reveal('teacher','student3')).json(),{available:false});
  assert.equal((await login('01103','9999',true)).status,401);
  assert.deepEqual(await(await reveal('teacher','student3')).json(),{available:false});
  assert.equal((await login('01103','0246')).status,200);
  assert.deepEqual(await(await reveal('teacher','student3')).json(),{available:false},'Old UI login has no capture flag');
  const informedLogin=await login('01103','0246',true);assert.equal(informedLogin.status,200,JSON.stringify(await informedLogin.clone().json()));
  assert.deepEqual(get(pinPaths.get('student3')!),legacyThree,'Capture never regenerates or resets the existing account');
  assert.deepEqual(await(await reveal('teacher','student3')).json(),{available:true,pin:'0246'});
  const readState=await portal('teacher','readState');assert.equal(readState.status,200);assert.doesNotMatch(JSON.stringify(await readState.json()),/"0246"|"ciphertext"|"iv"|pinVault|pinViewAudits/,'PIN escrow never enters the normal state DTO');

  // A student must verify their current PIN, cannot supply another UID, and
  // does not lose their session after a rejected current PIN.
  const unchangedProfile=snapshot('student3');
  assert.equal((await ownPassword('student3','8888','6813')).status,400);
  assert.deepEqual(snapshot('student3'),unchangedProfile);assert.deepEqual(get(pinPaths.get('student3')!),legacyThree);
  assert.equal((await portal('student3','readState')).status,200);
  assert.equal((await request('studentPasswordSelf','student3',{p:{currentPin:'0246',newPin:'6813',uid:'student4'},key:'forged-own-uid'})).status,400);
  assert.deepEqual(get(pinPaths.get('student4')!),legacyFour);
  assert.equal((await ownPassword('student3','0246','6813',undefined,'self-legacy-change')).status,200);
  const firstSelf=get(pinPaths.get('student3')!),firstOwnSnapshot=snapshot('student3');
  assert.equal(firstSelf.uid,'student3');assert.equal(firstSelf.scheme,'pin-hmac-v2');assert.equal(firstOwnSnapshot.version,2);assert.equal(firstSelf.authEmail,legacyThree.authEmail);
  assert.deepEqual(get(pinPaths.get('student4')!),legacyFour,'An own-PIN change never touches another student');
  assert.equal((await portal('student3','readState')).status,401);
  assert.equal((await login('01103','0246')).status,401);
  const firstOwnLogin=await login('01103','6813',true);assert.equal(firstOwnLogin.status,200);
  const firstRevision=(decodeJwt((await firstOwnLogin.json() as any).token).claims as any).loginRevision;
  assert.equal(firstRevision,firstSelf.loginRevision);assert.deepEqual(await(await reveal('teacher','student3')).json(),{available:true,pin:'6813'});

  // V2 uses its verifier, repeats the same own-only boundary, and revokes the
  // exact previously accepted session after the second successful change.
  const callsBeforeSecondSelf=passwordCalls;
  assert.equal((await ownPassword('student3','0000','9072',firstRevision)).status,400);
  assert.equal((await portal('student3','readState',{},firstRevision)).status,200);
  assert.equal((await ownPassword('student3','6813','9072',firstRevision,'self-v2-change')).status,200);
  const secondSelf=get(pinPaths.get('student3')!);assert.notEqual(secondSelf.loginRevision,firstRevision);assert.equal(snapshot('student3').version,3);
  assert.equal(passwordCalls,callsBeforeSecondSelf,'V2 current PIN confirmation never uses the legacy Auth password');
  assert.equal((await portal('student3','readState',{},firstRevision)).status,401);
  assert.equal((await ownPassword('student3','9072','6813',firstRevision)).status,401);
  assert.equal((await login('01103','6813')).status,401);
  assert.equal((await login('01103','9072')).status,429,'Five rejected PIN checks across login and self-change share one account budget');
  // Expire only this synthetic account's test window to continue successful-login assertions.
  set(`loginLimits/account_${await digest(classId+':01103')}`,{start:Date.now()-16*60000,count:5});
  const secondOwnLogin=await login('01103','9072');assert.equal(secondOwnLogin.status,200);
  const secondRevision=(decodeJwt((await secondOwnLogin.json() as any).token).claims as any).loginRevision;
  assert.equal((await portal('student3','readState',{},secondRevision)).status,200);
  assert.deepEqual(await(await reveal('teacher','student3')).json(),{available:true,pin:'9072'});
  assert.equal((await reveal('teacher','student3',undefined,firstOwnSnapshot)).status,400);

  // A legacy student can change directly without first capturing a PIN. Archive
  // hides reveal; restore retains the unchanged credential and encrypted PIN.
  assert.equal((await ownPassword('student4','0258','8640',undefined,'self-without-login-capture')).status,200);
  assert.deepEqual(await(await reveal('teacher','student4')).json(),{available:true,pin:'8640'});
  const beforeArchive=snapshot('student3');
  assert.equal((await portal('teacher','memberDelete',beforeArchive,undefined,'delete-own-pin-student')).status,200);
  assert.equal((await reveal('teacher','student3')).status,400);
  assert.equal((await portal('teacher','memberRestore',snapshot('student3'),undefined,'restore-own-pin-student')).status,200);
  assert.deepEqual(await(await reveal('teacher','student3')).json(),{available:true,pin:'9072'});

  // A complete explicit teacher reset includes inactive current students while
  // excluding archived students and the teacher's account. All requests remain synthetic.
  const inactive=main().members.find((member:any)=>member.id==='student2');
  assert.equal((await portal('teacher','member',{uid:'student2',active:false,delegations:inactive.delegations||[]},undefined,'inactive-before-all-reset')).status,200);
  assert.equal((await portal('teacher','memberDelete',snapshot('student4'),undefined,'archive-before-all-reset')).status,200);
  const resetRoster={students:main().members.filter((member:any)=>member.role==='student'&&member.deletedAt===undefined).map((member:any)=>snapshot(member.id))};
  assert.equal(resetRoster.students.length,3);
  const currentStudentRevision=main().members.find((member:any)=>member.id==='student3').loginRevision;
  before=commits;
  const beforeResetPrivateReads=reads.filter(path=>/\/(?:pinAccounts|studentPinVault)\//.test(path)).length;
  assert.equal((await request('studentPasswordReset',null,{p:resetRoster,key:'anonymous-all-reset'})).status,401);
  assert.equal((await request('studentPasswordReset','student3',{p:resetRoster,key:'student-all-reset'},currentStudentRevision)).status,400);
  assert.equal((await request('studentPasswordReset','teacher',{p:{...resetRoster,newPin:'1111'},key:'forged-all-reset'})).status,400);
  assert.equal((await request('studentPasswordReset','teacher',{p:{students:resetRoster.students.slice(0,1)},key:'partial-all-reset'})).status,400);
  assert.equal((await portal('teacher','memberPasswordsReset',{students:resetRoster.students.map((target:any)=>({...target,loginRevision:'a'.repeat(64)}))},undefined,'direct-all-reset')).status,400);
  assert.equal(commits,before,'Rejected reset routes do not commit any subset');
  assert.equal(reads.filter(path=>/\/(?:pinAccounts|studentPinVault)\//.test(path)).length,beforeResetPrivateReads,'Unauthorized and invalid reset calls never read private accounts/vaults');

  const teacherBeforeAll=structuredClone(main().members.find((member:any)=>member.id==='teacher'));
  const deletedBeforeAll=structuredClone(main().members.find((member:any)=>member.id==='student4'));
  const deletedCredentialBeforeAll=structuredClone(get(pinPaths.get('student4')!));
  const oldAllAccounts=new Map(resetRoster.students.map((target:any)=>[target.uid,structuredClone(get(pinPaths.get(target.uid)!))]));
  const allReset=await request('studentPasswordReset','teacher',{p:resetRoster,key:'teacher-all-reset'});
  assert.equal(allReset.status,200,JSON.stringify(await allReset.clone().json()));assert.deepEqual(await allReset.json(),{ok:true});assert.equal(allReset.headers.get('Cache-Control'),'no-store');
  assert.equal(commits,before+1,'All credential verifiers, encrypted vaults, revisions and device purges share one commit');
  assert.equal((await request('studentPasswordReset','teacher',{p:{students:[...resetRoster.students].reverse()},key:'teacher-all-reset'})).status,200);assert.equal(commits,before+1,'Exact reset retry reuses the receipt');
  for(const target of resetRoster.students){
   const account=get(pinPaths.get(target.uid)!),old=oldAllAccounts.get(target.uid) as any,member=main().members.find((row:any)=>row.id===target.uid);
   assert.equal(account.scheme,'pin-hmac-v2');assert.equal(account.uid,target.uid);assert.equal(account.authEmail,old.authEmail);assert.equal(account.version,old.version+1);assert.notEqual(account.loginRevision,old.loginRevision);
   assert.equal(member.profileVersion,target.version+1);assert.equal(member.loginRevision,account.loginRevision);assert.equal(account.active,member.active);
  }
  assert.deepEqual(main().members.find((member:any)=>member.id==='teacher'),teacherBeforeAll);assert.deepEqual(main().members.find((member:any)=>member.id==='student4'),deletedBeforeAll);assert.deepEqual(get(pinPaths.get('student4')!),deletedCredentialBeforeAll);
  assert.equal(get(pinPaths.get('student2')!).active,false,'Inactive current student receives a reset verifier without reactivation');
  assert.equal((await portal('student3','readState',{},currentStudentRevision)).status,401);
  for(const [uid,number,oldPin] of [['student1','01101','8652'],['student3','01103','9072']]){
   assert.equal((await login(number,oldPin)).status,401);
   const zeroLogin=await login(number,'0000');assert.equal(zeroLogin.status,200,JSON.stringify(await zeroLogin.clone().json()));
   const zeroCustom=decodeJwt((await zeroLogin.json() as any).token),zeroRevision=(zeroCustom.claims as any).loginRevision;
   assert.equal(zeroCustom.uid,uid);assert.equal(zeroRevision,get(pinPaths.get(uid)!).loginRevision);assert.equal((await portal(uid,'readState',{},zeroRevision)).status,200);
  }
  assert.equal((await login('01102','0000')).status,401,'Reset does not grant login to an inactive student');
  // Reactivation synchronizes the private mapping with membership without changing
  // the newly reset PIN or escrow. A prior session cannot regain access after either toggle.
  const inactiveResetAccount=structuredClone(get(pinPaths.get('student2')!)),inactiveResetRevision=inactiveResetAccount.loginRevision;
  const inactiveVaultPath=`classes/${classId}/studentPinVault/${await digest('student2')}`,inactiveResetVault=structuredClone(get(inactiveVaultPath));
  authUsers.get('student2')!.validSince='0';
  before=commits;
  const activate=await portal('teacher','member',{uid:'student2',active:true,delegations:[]},undefined,'activate-after-all-reset');
  assert.equal(activate.status,200,JSON.stringify(await activate.clone().json()));assert.equal(commits,before+1,'Membership, credential activation and session rotation share one commit');
  const activatedAccount=get(pinPaths.get('student2')!),activatedMember=main().members.find((member:any)=>member.id==='student2');
  assert.equal(activatedMember.active,true);assert.equal(activatedAccount.active,true);assert.equal(activatedAccount.version,inactiveResetAccount.version+1);assert.equal(activatedAccount.loginRevision,activatedMember.loginRevision);assert.notEqual(activatedAccount.loginRevision,inactiveResetRevision);
  assert.equal(activatedAccount.verifier,inactiveResetAccount.verifier);assert.equal(activatedAccount.salt,inactiveResetAccount.salt);assert.deepEqual(get(inactiveVaultPath),inactiveResetVault,'Activation leaves the current encrypted PIN untouched');
  assert.equal((await portal('student2','readState',{},inactiveResetRevision)).status,401,'The reset-era inactive session cannot revive after reactivation');
  const reactivatedLogin=await login('01102','0000');assert.equal(reactivatedLogin.status,200,JSON.stringify(await reactivatedLogin.clone().json()));const reactivatedCustom=decodeJwt((await reactivatedLogin.json() as any).token),reactivatedRevision=(reactivatedCustom.claims as any).loginRevision;
  assert.equal(reactivatedCustom.uid,'student2');assert.equal(reactivatedRevision,activatedMember.loginRevision);assert.equal((await portal('student2','readState',{},reactivatedRevision)).status,200,'Reactivated student can use their reset PIN with a new session');
  assert.deepEqual(await(await reveal('teacher','student2')).json(),{available:true,pin:'0000'});

  assert.equal((await login('01104','0000')).status,401,'Deleted student is excluded and remains unable to log in');
  assert.equal((await portal('teacher','readState')).status,200);
  assert.deepEqual(await(await reveal('teacher','student1')).json(),{available:true,pin:'0000'});

  // Only dedicated successful reveal responses carry PIN text. Database
  // credentials, escrow, audits, receipts, and request-limit docs never do.
  for(const [name,document] of docs){
   const serialized=JSON.stringify(decode({mapValue:{fields:document.fields}}));
   assert.doesNotMatch(serialized,/"(?:0000|0246|0258|6813|9072|8640)"|"currentPin"|"newPin"|synthetic-only-pepper/,'No plaintext PIN or server secret in database: '+name);
  }
 }finally{globalThis.fetch=original;}
});
