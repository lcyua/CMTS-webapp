/** Real Firestore REST checks. This runner refuses every non-loopback/non-demo target. */
import assert from 'node:assert/strict';
import {balance,expiry,kstDate,type State} from '../src/domain';
import {seed} from '../src/seed';
import {Store,type Document} from '../worker/store';
import {HISTORY_TABLES,StateRepository,partitionState,findStoredRecord,type Write} from '../worker/state-repository';
import {digest,pinPassword} from '../worker/credentials';
import {submitExam,readExamPhoto} from '../worker/exam-attachments';
import {MAX_EXAM_PHOTO_BYTES,type PhotoUpload} from '../src/exam-photo';
import {syntheticPhoto} from '../tests/helpers/exam-photo-fixture';
import {makeSnapshot,validateSnapshot,type PhotoBackup} from './maintenance-core';
import {changeStudentPassword,changeOwnStudentPassword,verifyStudentPinV2} from '../worker/student-password';
import {changeStudentMembership} from '../worker/student-membership';
import {resetAllStudentPasswords} from '../worker/student-password-reset';
import {changeStudentAccess} from '../worker/student-access';
import {groupsOf} from '../src/cleaning-plan';
import {captureVerifiedStudentPin,revealStudentPin,studentPinVaultPath,openStudentPin} from '../worker/student-pin-vault';

const project='demo-worker-firestore';
const host=process.env.FIRESTORE_EMULATOR_HOST;
if(!host||!/^(127\.0\.0\.1|localhost|\[::1\]):[1-9]\d{0,4}$/.test(host))throw Error('Set FIRESTORE_EMULATOR_HOST to an explicit loopback host:port.');
if(Number(host.slice(host.lastIndexOf(':')+1))>65535)throw Error('Invalid emulator port.');
for(const name of ['GCLOUD_PROJECT','GOOGLE_CLOUD_PROJECT'])if(process.env[name]&&process.env[name]!==project)throw Error(`${name} must equal ${project}.`);
const nativeFetch=globalThis.fetch;
globalThis.fetch=(async(input,init)=>{
 const url=typeof input==='string'?input:input instanceof URL?input.href:input.url;
 if(!url.startsWith(`http://${host}/v1/projects/${project}/databases/(default)/documents`))throw Error('The emulator test refuses external network access.');
 const response=await nativeFetch(input,{...init,redirect:'error'});
 if(!response.ok&&url.endsWith(':runQuery'))console.error('EMULATOR_QUERY_ERROR',JSON.stringify({url,query:JSON.parse(String(init?.body)),response:await response.clone().json()}));
 if(!response.ok&&url.endsWith(':commit')){const error=await response.clone().json() as any;if(error?.error?.status==='INVALID_ARGUMENT')console.error('EMULATOR_COMMIT_ERROR',JSON.stringify({status:error.error.status,message:error.error.message,writes:JSON.parse(String(init?.body)).writes?.length}));}
 return response;
}) as typeof fetch;
const suffix=Date.now().toString(36)+'-'+crypto.randomUUID().slice(0,8);
const stores:EmulatorStore[]=[];

class EmulatorStore extends Store {
 readonly paths=new Set<string>();
 readonly reads:string[]=[];
 readonly scope:string;
 constructor(classId:string){super(project,async()=>'owner');this.scope=`classes/${classId}/`;this.base=`http://${host}/v1/projects/${project}/databases/(default)/documents`;stores.push(this);}
 private guard(path:string){if(!path.startsWith(this.scope)||path.includes('..'))throw Error('Test operation escaped its synthetic class.');}
 override async get(path:string):Promise<Document|null>{this.guard(path);this.reads.push(path);return super.get(path);}
 override async getMany(paths:string[]){paths.forEach(path=>this.guard(path));this.reads.push(...paths);return super.getMany(paths);}
 override async put(writes:Write[]){for(const write of writes){this.guard(write.path);this.paths.add(write.path);}return super.put(writes);}
 override async request(url:string,init:RequestInit={}){
  if(!url.startsWith(this.base)||!url.startsWith(`http://${host}/`))throw Error('Only this loopback demo database may be contacted.');
  if(url.endsWith(':commit')&&init.body){for(const write of JSON.parse(String(init.body)).writes||[]){const name=write.update?.name||write.verify||write.delete;if(typeof name!=='string'||!name.startsWith(`projects/${project}/databases/(default)/documents/`))throw Error('Invalid synthetic write.');const path=name.split('/documents/')[1];this.guard(path);if(write.update)this.paths.add(path);}}
  return super.request(url,init);
 }
 async clean(){const paths=[...this.paths];for(let start=0;start<paths.length;start+=400)await this.request(`${this.base}:commit`,{method:'POST',body:JSON.stringify({writes:paths.slice(start,start+400).map(path=>({delete:`projects/${project}/databases/(default)/documents/${path}`}))})});for(let start=0;start<paths.length;start+=100)assert.ok((await this.getMany(paths.slice(start,start+100))).every(document=>document===null),'A tracked synthetic document survived cleanup.');}
}
function fixture():State{
 const state=seed();for(const table of HISTORY_TABLES)state[table]=[];
 state.members=[{id:'teacher',role:'teacher',active:true,name:'Synthetic Teacher'},{id:'student1',role:'student',active:true,name:'Synthetic Student One',studentNo:'00001'},{id:'student2',role:'student',active:true,name:'Synthetic Student Two',studentNo:'00002'}];
 state.roles=[];state.items=[{id:'test-item',name:'Synthetic Item',price:40,needDate:false,active:true,version:1}];return state;
}
function check(name:string){console.log(`PASS ${name}`);}
/** Keep the native boundary fixture synthetic while exercising a full-size Firestore string. */
function largeSyntheticPhoto():PhotoUpload{
 const source=Buffer.from(syntheticPhoto('synthetic-boundary.jpg').data,'base64'),chunks=[source.subarray(0,2)];let remaining=MAX_EXAM_PHOTO_BYTES-source.length;
 while(remaining){const length=Math.min(remaining,65537),segment=Buffer.alloc(length);assert.ok(length>=4);segment[0]=0xff;segment[1]=0xfe;segment[2]=(length-2)>>8;segment[3]=(length-2)&0xff;chunks.push(segment);remaining-=length;}
 chunks.push(source.subarray(2));const bytes=Buffer.concat(chunks);return {name:'synthetic-boundary.jpg',contentType:'image/jpeg',data:bytes.toString('base64'),size:bytes.length};
}

const mainErrors:unknown[]=[];
try{
 const classId='worker-rest-'+suffix,store=new EmulatorStore(classId),repository=new StateRepository(store,classId),state=fixture(),now=Date.now();
 await store.put([{path:repository.statePath,value:state,previous:null}]);
 const batch=await store.getMany([repository.statePath,`classes/${classId}/private/missing`]);assert.ok(batch[0]);assert.equal(batch[1],null);
 assert.equal((await repository.readState('student1')).members.find(m=>m.id==='student1')?.name,'Synthetic Student One');assert.equal((await repository.readState('teacher')).quizzes.length,0);check('actual REST batchGet and empty nested runQuery');

 const grant={uid:'student1',amount:50,reason:'Synthetic initial grant'};
 await repository.execute('teacher','points',grant,'initial',now);
 assert.equal(balance(await repository.readState('student1'),'student1',now).available,50);
 const meta=store.value(await store.get(repository.statePath));assert.equal(meta._storage.version,1);assert.equal(meta.lots.length,0);
 const backupId=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(batch[0]!.updateTime))),b=>b.toString(16).padStart(2,'0')).join('');
 const backup=store.value(await store.get(`classes/${classId}/migrationBackups/${backupId}`));assert.deepEqual(backup.state,state);
 assert.equal((await repository.execute('teacher','points',grant,'initial',now)).duplicate,true);
 await assert.rejects(repository.execute('teacher','points',{...grant,amount:51},'initial',now),/동일 요청/);check('atomic migration, immutable backup, summaries and durable receipts');

 const sameGrant={uid:'student1',amount:10,reason:'Synthetic concurrent grant'};
 const repeated=await Promise.all(Array.from({length:6},()=>repository.execute('teacher','points',sameGrant,'same-concurrent-key',now+1)));
 assert.equal(repeated.filter(result=>!result.duplicate).length,1);
 assert.equal(balance(await repository.readState('student1'),'student1',now).available,60);check('six real concurrent commits apply a request once');

 const purchases=await Promise.allSettled(Array.from({length:6},(_,i)=>repository.execute('student1','shop',{itemId:'test-item'},'purchase-'+i,now+2)));
 assert.equal(purchases.filter(result=>result.status==='fulfilled').length,1);
 const afterPurchase=await repository.readState('student1');assert.deepEqual(balance(afterPurchase,'student1',now),{available:20,reserved:40});assert.equal(afterPurchase.requests.length,1);
 const request=afterPurchase.requests[0];await repository.execute('teacher','requestStatus',{id:request.id,status:'approved',version:request.version,reason:'Synthetic approval'},'approve',now+3);
 assert.deepEqual(balance(await repository.readState('student1'),'student1',now),{available:20,reserved:0});check('real CAS conflicts preserve FIFO and reject concurrent overspending');

 const date=kstDate(now);await repository.execute('teacher','save',{table:'quizzes',id:'synthetic-question',data:{date,question:'Synthetic question',options:['One','Two','Three','Four'],answer:1,explanation:'Synthetic explanation',active:true}},'question',now+4);
 const teacherState=await repository.readState('teacher');assert.equal(teacherState.quizzes[0].answer,1);const publicState=await repository.readState('student1');assert.equal(publicState.quizzes[0].answer,undefined);assert.equal(publicState.quizzes[0].explanation,undefined);
 await repository.execute('student1','quiz',{choice:1,version:1},'answer',now+5);await assert.rejects(repository.execute('student1','quiz',{choice:1,version:1},'answer-again',now+6),/이미 제출/);
 assert.equal(balance(await repository.readState('student1'),'student1',now).available,30);
 for(let i=0;i<2;i++)await repository.execute('teacher','save',{table:'notices',id:'synthetic-notice-'+i,data:{title:'Synthetic notice '+i,body:'Body',active:true,important:!!i}},'notice-'+i,now+6);
 const notices=await repository.listHistory('student1','notices',null,1);assert.ok(notices.nextCursor);assert.equal((await repository.listHistory('student1','notices',notices.nextCursor,1)).records.length,1);
 const ownHistory=await repository.listHistory('student1','events',null,1);assert.equal(ownHistory.records.length,1);assert.ok(ownHistory.nextCursor);
 const oldCursor=JSON.parse(atob(ownHistory.nextCursor!));delete oldCursor.afterSequence;const next=await repository.listHistory('student1','events',btoa(JSON.stringify(oldCursor)),1);assert.equal(next.records.length,1);assert.notEqual(next.records[0].historyId,ownHistory.records[0].historyId);
 assert.equal((await repository.listHistory('student2','events')).records.length,0);await assert.rejects(repository.listHistory('student1','audits'),/권한/);
 const inbox=await repository.listHistory('student1','inbox',null,1),unread=(await repository.readState('student1')).history.unreadInbox;
 await assert.rejects(repository.execute('student2','read',{id:inbox.records[0].id},'foreign-inbox',now+7),/알림/);
 await repository.execute('student1','read',{id:inbox.records[0].id},'own-inbox',now+7);assert.equal((await repository.readState('student1')).history.unreadInbox,unread-1);check('published quiz, actual reference cursors, history privacy and archived inbox writes');

 const largeClass='worker-rest-page-'+suffix,largeStore=new EmulatorStore(largeClass),largeState=fixture();
 for(let i=0;i<501;i++)largeState.lots.push({id:'lot-'+i,uid:'student1',total:1,available:1,reserved:0,spent:0,expired:0,acquiredAt:now+i,expiresAt:now+86400000+i});
 for(let i=0;i<72;i++)largeState.events.push({id:'event-'+i,uid:'student1',type:'grant',amount:1,reason:'Synthetic paged event',at:now+i});
 const prepared=partitionState(largeState,largeClass,0,'synthetic_generation',now);
 for(let offset=0;offset<prepared.records.length;offset+=400)await largeStore.put(prepared.records.slice(offset,offset+400).map(row=>({...row,previous:null})));
 const largeRepository=new StateRepository(largeStore,largeClass);await largeStore.put([{path:largeRepository.statePath,value:prepared.main,previous:null}]);
 await largeRepository.execute('teacher','points',{uid:'student1',amount:-1,reason:'Synthetic complete range query'},'debit',now+1);
 assert.equal(balance(await largeRepository.readState('student1'),'student1',now).available,500);
 const firstPage=await largeRepository.listHistory('student1','events',null,50);assert.equal(firstPage.records.length,50);assert.ok(firstPage.nextCursor);
 const lastPage=await largeRepository.listHistory('student1','events',firstPage.nextCursor,50);assert.equal(lastPage.records.length,23);
 assert.equal(new Set([...firstPage.records,...lastPage.records].map(row=>row.historyId)).size,73);check('501-row inequality pagination, generation paths and full bounded history');
 const profileClass='worker-rest-profile-'+suffix,profileStore=new EmulatorStore(profileClass),profileRepository=new StateRepository(profileStore,profileClass),profileState=fixture();
 const profileUIDs=profileState.members.map(member=>member.id).sort(),profilePath=async(studentNo:string)=>`classes/${profileClass}/pinAccounts/${await digest(profileClass+':'+studentNo)}`;
 const originalPath=await profilePath('00001'),renamedPath=await profilePath('00101');
 const credential={uid:'student1',studentNo:'00001',active:true,scheme:'firebase-password-v1',salt:'e'.repeat(32),authEmail:'student1@students.wooriban-2027.invalid',version:1,createdAt:now};
 await profileStore.put([{path:profileRepository.statePath,value:profileState,previous:null},{path:originalPath,value:credential,previous:null}]);
 const originalDerived=await pinPassword('0123','synthetic-native-pepper-'.repeat(3),credential.salt),readsBeforeName=profileStore.reads.length;
 await profileRepository.execute('teacher','memberProfile',{uid:'student1',name:'  Synthetic Renamed Student  ',studentNo:'00001',previousStudentNo:'00001',version:1},'profile-name',now);
 assert.ok(profileStore.reads.slice(readsBeforeName).every(path=>!path.includes('/pinAccounts/')),'Name-only edits must not read credentials.');
 const named=await profileRepository.readState('teacher');assert.equal(named.members.find(member=>member.id==='student1')?.name,'Synthetic Renamed Student');assert.equal(named.members.find(member=>member.id==='student1')?.profileVersion,2);
 assert.deepEqual(profileStore.value(await profileStore.get(originalPath)),credential);
 const rename={uid:'student1',name:'Synthetic Renamed Student',studentNo:'00101',previousStudentNo:'00001',version:2};
 await profileRepository.execute('teacher','memberProfile',rename,'profile-rename',now+1);
 const moved=profileStore.value(await profileStore.get(renamedPath)),retired=profileStore.value(await profileStore.get(originalPath));
 for(const key of ['uid','salt','authEmail','active','scheme'] as const)assert.equal(moved[key],credential[key]);
 assert.equal(moved.studentNo,'00101');assert.equal(moved.version,2);assert.equal(retired.active,false);assert.equal(retired.scheme,'student-number-retired-v1');assert.equal(retired.salt,undefined);assert.equal(retired.authEmail,undefined);
 const renamed=await profileRepository.readState('student1');assert.equal(renamed.members.find(member=>member.id==='student1')?.studentNo,'00101');assert.deepEqual(renamed.members.map(member=>member.id).sort(),profileUIDs);
 const readsBeforeRetry=profileStore.reads.length;assert.equal((await profileRepository.execute('teacher','memberProfile',rename,'profile-rename',now+2)).duplicate,true);assert.ok(profileStore.reads.slice(readsBeforeRetry).every(path=>!path.includes('/pinAccounts/')));
 await profileRepository.execute('teacher','memberProfile',{uid:'student1',name:'Synthetic Renamed Student',studentNo:'00001',previousStudentNo:'00101',version:3},'profile-revert',now+3);
 const restoredCredential=profileStore.value(await profileStore.get(originalPath)),retiredTypo=profileStore.value(await profileStore.get(renamedPath)),restoredProfile=await profileRepository.readState('teacher');
 for(const key of ['uid','salt','authEmail','active','scheme'] as const)assert.equal(restoredCredential[key],credential[key]);
 assert.equal(restoredCredential.version,3);assert.equal(retiredTypo.active,false);assert.equal(retiredTypo.salt,undefined);assert.equal(retiredTypo.authEmail,undefined);
 assert.equal(restoredProfile.members.find(member=>member.id==='student1')?.studentNo,'00001');assert.equal(restoredProfile.members.find(member=>member.id==='student1')?.profileVersion,4);assert.deepEqual(restoredProfile.members.map(member=>member.id).sort(),profileUIDs);
 assert.equal(await pinPassword('0123','synthetic-native-pepper-'.repeat(3),restoredCredential.salt),originalDerived);
 const profileAudits=await profileRepository.listHistory('teacher','audits');assert.equal(profileAudits.records.length,3);assert.doesNotMatch(JSON.stringify(profileAudits.records),/authEmail|salt|firebase-password-v1|synthetic-native-pepper/);assert.doesNotMatch(JSON.stringify(profileAudits.records.map(record=>record.input)),/0123/);check('native profile rename, retired-number revert, credential preservation and zero-read name edits');
 const photoClass='worker-rest-photo-'+suffix,photoStore=new EmulatorStore(photoClass),photoRepository=new StateRepository(photoStore,photoClass),photoState=fixture(),photo=largeSyntheticPhoto();
 await photoStore.put([{path:photoRepository.statePath,value:photoState,previous:null}]);
 const application={typeId:photoState.examTypes[0].id,date:'2099-01-01',start:'10:00',periodStart:1,periodEnd:7,photoUpload:photo};
 await submitExam(photoRepository,'student1',application,'native-photo-new',now);
 const photoView=await photoRepository.readState('student1'),exam=photoView.exams[0];assert.ok(exam?.attachment);assert.equal(exam.attachment.size,MAX_EXAM_PHOTO_BYTES);assert.equal(exam.periodStart,1);assert.equal(exam.periodEnd,7);
 assert.deepEqual(await readExamPhoto(photoRepository,'student1',exam.id,exam.attachment.id),photo);assert.deepEqual(await readExamPhoto(photoRepository,'teacher',exam.id),photo);
 const foreignReadStart=photoStore.reads.length;await assert.rejects(readExamPhoto(photoRepository,'student2',exam.id),/권한/);assert.ok(photoStore.reads.slice(foreignReadStart).every(path=>!path.includes('/examAttachments/')));
 assert.equal((await submitExam(photoRepository,'student1',application,'native-photo-new',now+1)).duplicate,true);
 await assert.rejects(submitExam(photoRepository,'student1',{...application,photoUpload:{...photo,name:'synthetic-other.jpg'}},'native-photo-new',now+2),/동일 요청/);
 const storedPhoto=photoStore.value(await photoStore.get(`classes/${photoClass}/examAttachments/${exam.attachment.id}`));assert.deepEqual(storedPhoto.photo,photo);
 const purePhotoState=fixture();purePhotoState.exams=[(await findStoredRecord(photoStore,photoClass,'exams',exam.id))!.record];
 const photoAudits=(await photoRepository.listHistory('teacher','audits')).records;assert.ok(photoAudits.length);assert.ok(!JSON.stringify(photoAudits).includes(photo.data));
 assert.ok(!JSON.stringify(photoStore.value(await photoStore.get(photoRepository.statePath))).includes(photo.data));
 const photoBackups:PhotoBackup[]=[{id:exam.attachment.id,...storedPhoto}];
 // This maintenance project ID is validation metadata only; the transport above still refuses every production URL.
 const captured=makeSnapshot(purePhotoState,{projectId:'wooriban-2027',classId:photoClass,sourceUpdateTime:'2026-12-08T00:00:00.000000001Z',createdAt:'2026-12-08T00:00:01.000Z',reason:'manual',layout:'partitioned-v1'},[],photoBackups);
 assert.equal(captured.version,2);assert.deepEqual(validateSnapshot(JSON.parse(JSON.stringify(captured)),'wooriban-2027',photoClass),captured);
 const replacement=syntheticPhoto('synthetic-replacement.jpg');
 await submitExam(photoRepository,'student1',{...application,id:exam.id,version:1,start:'11:00',photoUpload:replacement},'native-photo-replace',now+3);
 const replaced=(await photoRepository.readState('teacher')).exams.find(row=>row.id===exam.id)!;assert.notEqual(replaced.attachment.id,exam.attachment.id);
 assert.deepEqual(await readExamPhoto(photoRepository,'student1',exam.id,replaced.attachment.id),replacement);await assert.rejects(readExamPhoto(photoRepository,'teacher',exam.id,exam.attachment.id),/권한/);
 const retiredPhoto=photoStore.value(await photoStore.get(`classes/${photoClass}/examAttachments/${exam.attachment.id}`));assert.equal(retiredPhoto.deleted,true);assert.equal(retiredPhoto.photo,undefined);
 assert.deepEqual(captured.photos?.[0]?.photo,photo,'The validated snapshot retains original bytes after native replacement.');
 await photoRepository.execute('teacher','member',{uid:'student1',active:false,delegations:[]},'native-photo-inactive',now+4);
 await assert.rejects(readExamPhoto(photoRepository,'student1',exam.id),/권한|활성/);assert.deepEqual(await readExamPhoto(photoRepository,'teacher',exam.id),replacement);
 check('native 300KiB photo storage, private reads, atomic replacement and v2 backup byte retention');
 const passwordClass='worker-rest-password-'+suffix,passwordStore=new EmulatorStore(passwordClass),passwordRepository=new StateRepository(passwordStore,passwordClass),passwordState=fixture();
 const passwordPath=`classes/${passwordClass}/pinAccounts/${await digest(passwordClass+':00001')}`,passwordRegistry=`classes/${passwordClass}/pushUsers/${await digest('student1')}`;
 const originalPasswordAccount={uid:'student1',studentNo:'00001',active:true,scheme:'firebase-password-v1',salt:'f'.repeat(32),authEmail:'student1@students.wooriban-2027.invalid',version:1,createdAt:now};
 passwordState.roles=[{id:'synthetic-role',name:'Synthetic Role',active:true,points:1,uids:['student1'],version:1}];
 const historicalExam={id:'synthetic-retained-exam',uid:'student1',name:'Historical Synthetic Name',studentNo:'00001',typeId:passwordState.examTypes[0].id,typeName:passwordState.examTypes[0].name,date:'2099-01-01',start:'09:00',status:'approved',version:1,at:now};passwordState.exams=[historicalExam];
 await passwordStore.put([{path:passwordRepository.statePath,value:passwordState,previous:null},{path:passwordPath,value:originalPasswordAccount,previous:null},{path:passwordRegistry,value:{devices:[{deviceId:'synthetic-device',token:'synthetic-token'}],updatedAt:now},previous:null}]);
 const legacySession=new StateRepository(passwordStore,passwordClass,{uid:'student1'});await legacySession.readState('student1');
 const newPassword={uid:'student1',version:1,previousStudentNo:'00001',newPin:'9876'},syntheticPepper='synthetic-native-password-pepper-'.repeat(3);
 await changeStudentPassword(passwordRepository,'teacher',newPassword,'native-password-reset',syntheticPepper,now+1);
 const passwordAccount=passwordStore.value(await passwordStore.get(passwordPath)),passwordMember=passwordStore.value(await passwordStore.get(passwordRepository.statePath)).members.find((member:any)=>member.id==='student1');
 assert.equal(passwordAccount.uid,originalPasswordAccount.uid);assert.equal(passwordAccount.authEmail,originalPasswordAccount.authEmail);assert.equal(passwordAccount.version,2);assert.equal(passwordAccount.loginRevision,passwordMember.loginRevision);
 assert.equal(await verifyStudentPinV2('9876',syntheticPepper,passwordAccount,'student1'),true);assert.equal(await verifyStudentPinV2('2468',syntheticPepper,passwordAccount,'student1'),false);assert.equal(await verifyStudentPinV2('9876',syntheticPepper,passwordAccount,'student2'),false);
 assert.deepEqual(passwordStore.value(await passwordStore.get(passwordRegistry)).devices,[]);
 await assert.rejects(legacySession.readState('student1'),/비밀번호|로그인/);
 const freshSession=new StateRepository(passwordStore,passwordClass,{uid:'student1',loginRevision:passwordMember.loginRevision}),freshView=await freshSession.readState('student1');
 assert.equal(freshView.members.find(member=>member.id==='student1')?.loginRevision,undefined);assert.deepEqual((await freshSession.listHistory('student1','exams')).records[0].name,historicalExam.name);
 assert.equal((await changeStudentPassword(passwordRepository,'teacher',newPassword,'native-password-reset',syntheticPepper,now+2)).duplicate,true);
 await assert.rejects(changeStudentPassword(passwordRepository,'teacher',{...newPassword,newPin:'5555'},'native-password-reset',syntheticPepper,now+2),/동일 요청/);
 const staleBefore=structuredClone(passwordStore.value(await passwordStore.get(passwordPath)));
 await assert.rejects(changeStudentPassword(passwordRepository,'teacher',newPassword,'native-password-stale',syntheticPepper,now+2),/학생정보/);assert.deepEqual(passwordStore.value(await passwordStore.get(passwordPath)),staleBefore);
 const readsBeforeBulk=passwordStore.reads.length;
 await passwordRepository.execute('teacher','memberNames',{changes:[{uid:'student1',name:'Synthetic Bulk One',version:2,previousStudentNo:'00001'},{uid:'student2',name:'Synthetic Bulk Two',version:1,previousStudentNo:'00002'}]},'native-bulk-names',now+3);
 assert.ok(passwordStore.reads.slice(readsBeforeBulk).every(path=>!path.includes('/pinAccounts/')),'Bulk names must not read credential documents.');
 const bulkView=await passwordRepository.readState('teacher');assert.equal(bulkView.members.find(member=>member.id==='student1')?.name,'Synthetic Bulk One');assert.equal(bulkView.members.find(member=>member.id==='student2')?.name,'Synthetic Bulk Two');
 await changeStudentMembership(passwordRepository,'teacher','memberDelete',{uid:'student1',version:3,previousStudentNo:'00001'},'native-student-delete',now+4);
 const archived=passwordStore.value(await passwordStore.get(passwordRepository.statePath)),archivedAccount=passwordStore.value(await passwordStore.get(passwordPath));assert.equal(archivedAccount.active,false);assert.equal(archived.members.find((member:any)=>member.id==='student1').active,false);assert.ok(archived.plans.every((plan:any)=>!plan.assignments.includes('student1')));assert.deepEqual(archived.roles[0].uids,[]);
 await assert.rejects(freshSession.readState('student1'),/비밀번호|로그인|활성/);
 await changeStudentMembership(passwordRepository,'teacher','memberRestore',{uid:'student1',version:4,previousStudentNo:'00001'},'native-student-restore',now+5);
 const restoredPasswordAccount=passwordStore.value(await passwordStore.get(passwordPath)),restoredPasswordMember=passwordStore.value(await passwordStore.get(passwordRepository.statePath)).members.find((member:any)=>member.id==='student1');
 assert.equal(restoredPasswordAccount.active,true);assert.equal(restoredPasswordAccount.version,4);assert.equal(restoredPasswordAccount.verifier,passwordAccount.verifier);assert.equal(restoredPasswordAccount.salt,passwordAccount.salt);assert.equal(restoredPasswordAccount.loginRevision,restoredPasswordMember.loginRevision);assert.notEqual(restoredPasswordMember.loginRevision,passwordMember.loginRevision);
 assert.equal(await verifyStudentPinV2('9876',syntheticPepper,restoredPasswordAccount,'student1'),true);await assert.rejects(freshSession.readState('student1'),/비밀번호|로그인/);
 const restoredSession=new StateRepository(passwordStore,passwordClass,{uid:'student1',loginRevision:restoredPasswordMember.loginRevision});await restoredSession.readState('student1');
 const retained=(await passwordRepository.listHistory('teacher','exams')).records.find(row=>row.id===historicalExam.id)!;for(const field of ['uid','name','studentNo','typeId','date','status'])assert.equal(retained[field],historicalExam[field as keyof typeof historicalExam]);
 const passwordAudits=(await passwordRepository.listHistory('teacher','audits')).records;assert.doesNotMatch(JSON.stringify(passwordAudits),/"newPin"|\\"newPin\\"|"9876"|\\"9876\\"|"verifier"|"salt"|"authEmail"/);
 check('native atomic PIN replacement, session revocation, zero-read bulk names and reversible archival');
 const vaultClass='worker-rest-vault-'+suffix,vaultStore=new EmulatorStore(vaultClass),vaultRepository=new StateRepository(vaultStore,vaultClass),vaultState=fixture(),vaultPepper='synthetic-native-vault-pepper-'.repeat(3);
 const vaultAccountPath=`classes/${vaultClass}/pinAccounts/${await digest(vaultClass+':00001')}`,vaultPath=await studentPinVaultPath(vaultClass,'student1');
 const vaultAccount={uid:'student1',studentNo:'00001',active:true,scheme:'firebase-password-v1',salt:'a'.repeat(32),authEmail:'student1@students.wooriban-2027.invalid',version:1,createdAt:now},vaultSelected={uid:'student1',version:1,previousStudentNo:'00001'};
 await vaultStore.put([{path:vaultRepository.statePath,value:vaultState,previous:null},{path:vaultAccountPath,value:vaultAccount,previous:null}]);
 // These actual REST commits exercise verify exists:false for missing vault and missing credential docs.
 assert.deepEqual(await revealStudentPin(vaultRepository,'teacher',vaultSelected,vaultPepper,now),{available:false});
 assert.deepEqual(await revealStudentPin(vaultRepository,'teacher',{uid:'student2',version:1,previousStudentNo:'00002'},vaultPepper,now+1),{available:false});
 const privateReadsStart=vaultStore.reads.length;await assert.rejects(revealStudentPin(vaultRepository,'student1',vaultSelected,vaultPepper,now+2),/교사/);assert.ok(vaultStore.reads.slice(privateReadsStart).every(path=>path===vaultRepository.statePath));
 await captureVerifiedStudentPin(vaultRepository,vaultAccount,'0123',vaultPepper,now+3);
 assert.deepEqual(await revealStudentPin(vaultRepository,'teacher',vaultSelected,vaultPepper,now+4),{available:true,pin:'0123'});
 const nativeVault=vaultStore.value(await vaultStore.get(vaultPath));assert.equal(await openStudentPin(vaultClass,vaultAccount,nativeVault,vaultPepper),'0123');assert.doesNotMatch(JSON.stringify(nativeVault),/"0123"|"salt"|"verifier"|"authEmail"/);
 await changeStudentPassword(vaultRepository,'teacher',{uid:'student1',version:1,previousStudentNo:'00001',newPin:'9876'},'native-vault-teacher-reset',vaultPepper,now+5);
 assert.deepEqual(await revealStudentPin(vaultRepository,'teacher',{...vaultSelected,version:2},vaultPepper,now+6),{available:true,pin:'9876'});
 await assert.rejects(captureVerifiedStudentPin(vaultRepository,vaultAccount,'0123',vaultPepper,now+7),/변경/);
 const beforeSelf=vaultStore.value(await vaultStore.get(vaultRepository.statePath)).members.find((member:any)=>member.id==='student1'),ownSession=new StateRepository(vaultStore,vaultClass,{uid:'student1',loginRevision:beforeSelf.loginRevision});
 await changeOwnStudentPassword(ownSession,'student1',{currentPin:'9876',newPin:'0001'},'native-vault-self-reset',vaultPepper,async()=>{throw Error('v2 self change must not contact legacy Auth');},now+8);
 assert.deepEqual(await revealStudentPin(vaultRepository,'teacher',{...vaultSelected,version:3},vaultPepper,now+9),{available:true,pin:'0001'});
 await assert.rejects(ownSession.readState('student1'),/비밀번호|로그인/);
 const finalVault=vaultStore.value(await vaultStore.get(vaultPath)),finalAccount=vaultStore.value(await vaultStore.get(vaultAccountPath));assert.equal(finalVault.source,'self-change');assert.equal(await openStudentPin(vaultClass,finalAccount,finalVault,vaultPepper),'0001');assert.equal(await verifyStudentPinV2('0001',vaultPepper,finalAccount,'student1'),true);
 const nativeViewAudits=[...vaultStore.paths].filter(path=>path.includes('/pinViewAudits/'));assert.equal(nativeViewAudits.length,5);for(const path of nativeViewAudits){const audit=vaultStore.value(await vaultStore.get(path));assert.deepEqual(Object.keys(audit).sort(),['action','actor','at','available','uid']);assert.doesNotMatch(JSON.stringify(audit),/"0123"|"9876"|"0001"/);}
 check('native encrypted PIN capture, missing-document verify, private reveal audit and self-change atomic vault update');

 const shopClass='worker-rest-shop-'+suffix,shopStore=new EmulatorStore(shopClass),shopRepository=new StateRepository(shopStore,shopClass),shopState=fixture();
 shopState.items.push({id:'synthetic-earning',name:'Synthetic earning task',price:125,pointMode:'earn',needDate:false,active:true,version:1});
 await shopStore.put([{path:shopRepository.statePath,value:shopState,previous:null}]);
 await shopRepository.execute('student1','shop',{itemId:'synthetic-earning'},'native-earning-request',now);
 const earningView=await shopRepository.readState('student1'),earningRequest=earningView.requests[0];
 assert.equal(earningRequest.pointMode,'earn');assert.equal(earningRequest.price,125);assert.deepEqual(earningRequest.allocations,[]);assert.deepEqual(balance(earningView,'student1',now),{available:0,reserved:0});
 assert.equal(shopStore.value(await shopStore.get(shopRepository.statePath)).requests.length,0,'Pending earning request has migrated to history.');
 await shopRepository.execute('teacher','save',{table:'items',id:'synthetic-earning',version:1,data:{name:'Changed after submission',price:900,pointMode:'spend'}},'native-earning-edit',now+1);
 await assert.rejects(shopRepository.execute('student2','requestStatus',{id:earningRequest.id,status:'approved',version:1},'native-earning-forbidden',now+2),/교사/);
 const earningApproval={id:earningRequest.id,status:'approved',version:1,reason:'Synthetic work verified'},earningAt=now+60000;
 const approvalKeys=['native-earning-race-one','native-earning-race-two'];
 const earningResults=await Promise.allSettled(approvalKeys.map(key=>shopRepository.execute('teacher','requestStatus',earningApproval,key,earningAt)));
 assert.equal(earningResults.filter(result=>result.status==='fulfilled').length,1);assert.equal(earningResults.filter(result=>result.status==='rejected').length,1);
 const grantedLots=(await shopRepository.listHistory('teacher','lots')).records;assert.equal(grantedLots.length,1);assert.equal(grantedLots[0].total,125);assert.equal(grantedLots[0].acquiredAt,earningAt);assert.equal(grantedLots[0].expiresAt,expiry(earningAt));
 const grantedStored=(await findStoredRecord(shopStore,shopClass,'lots',grantedLots[0].id))!,grantedMirror=shopStore.value(await shopStore.get(`classes/${shopClass}/members/student1/history_lots/${grantedStored.path.split('/').at(-1)}`));assert.deepEqual(grantedMirror.record,grantedStored.record);
 const grantedRequest=(await findStoredRecord(shopStore,shopClass,'requests',earningRequest.id))!,requestMirror=shopStore.value(await shopStore.get(`classes/${shopClass}/members/student1/history_requests/${grantedRequest.path.split('/').at(-1)}`));assert.deepEqual(requestMirror.record,grantedRequest.record);assert.equal(grantedRequest.record.pointMode,'earn');assert.equal(grantedRequest.record.price,125);assert.equal(grantedRequest.record.name,'Synthetic earning task');
 const earningMeta=shopStore.value(await shopStore.get(shopRepository.statePath))._storage;assert.equal(earningMeta.counts.lots,1);assert.deepEqual(earningMeta.balances.student1[String(expiry(earningAt))],{available:125,reserved:0});
 const winningKey=approvalKeys[earningResults.findIndex(result=>result.status==='fulfilled')];assert.equal((await shopRepository.execute('teacher','requestStatus',earningApproval,winningKey,earningAt+1)).duplicate,true);
 assert.equal((await shopRepository.listHistory('teacher','lots')).records.length,1);assert.equal((await shopRepository.listHistory('student1','events')).records.filter(event=>event.type==='grant').length,1);
 await shopRepository.execute('student1','shop',{itemId:'test-item'},'native-legacy-spend',earningAt+2);
 const legacySpending=(await shopRepository.readState('student1')).requests.find(request=>request.status==='pending')!;assert.equal(legacySpending.pointMode,'spend');assert.equal(legacySpending.price,40);assert.deepEqual(balance(await shopRepository.readState('student1'),'student1',earningAt+2),{available:85,reserved:40});
 await shopRepository.execute('student1','requestStatus',{id:legacySpending.id,status:'cancelled',version:1},'native-legacy-spend-cancel',earningAt+3);assert.deepEqual(balance(await shopRepository.readState('student1'),'student1',earningAt+3),{available:125,reserved:0});
 check('native archived earning snapshot, concurrent approval grant, owner mirrors, balance metadata and legacy spending');

 const classManagementId='worker-rest-class-management-'+suffix,classManagementStore=new EmulatorStore(classManagementId),classManagementRepository=new StateRepository(classManagementStore,classManagementId),classManagementState=fixture();
 classManagementState.members.find(member=>member.id==='student2')!.delegations=['cleaning'];
 const cleaningAccountPath=`classes/${classManagementId}/pinAccounts/${await digest(classManagementId+':00001')}`;
 await classManagementStore.put([{path:classManagementRepository.statePath,value:classManagementState,previous:null},{path:cleaningAccountPath,value:{uid:'student1',studentNo:'00001',active:true,scheme:'firebase-password-v1',salt:'a'.repeat(32),authEmail:'student1@students.wooriban-2027.invalid',version:1,createdAt:now},previous:null}]);
 await classManagementRepository.execute('teacher','plan',{id:'cleaning',version:1,groups:[['student1','student2'],[],[],[]],labels:['Shared','Back','Hall','Windows'],points:[10,99,0,0]},'native-shared-cleaning',now);
 await classManagementRepository.execute('student2','plan',{id:'cleaning',version:2,groups:[['student1','student2'],[],[],[],[]],labels:['Shared','Back','Hall','Windows','Delegated new zone']},'native-delegated-cleaning',now+1);
 let classCleaning=classManagementStore.value(await classManagementStore.get(classManagementRepository.statePath)).plans.find((plan:any)=>plan.id==='cleaning');assert.deepEqual(classCleaning.points,[10,99,0,0,0]);assert.deepEqual(groupsOf(classCleaning)[0],['student1','student2']);
 await assert.rejects(classManagementRepository.execute('student2','plan',{id:'cleaning',version:3,groups:groupsOf(classCleaning),labels:classCleaning.labels,points:[500,99,0,0,0]},'native-forged-cleaning-points',now+2),/교사/);
 await classManagementRepository.execute('teacher','leadership',{president:{uid:'student1',points:30,roleId:null,version:null},vicePresident:{uid:'student2',points:20,roleId:null,version:null}},'native-leadership',now+2);
 await Promise.all(['native-combined-one','native-combined-two'].map(key=>classManagementRepository.execute('teacher','payout',{month:'2027-03'},key,now+3)));
 assert.deepEqual(balance(await classManagementRepository.readState('student1'),'student1',now),{available:40,reserved:0});assert.deepEqual(balance(await classManagementRepository.readState('student2'),'student2',now),{available:30,reserved:0});
 let combinedPayouts=(await classManagementRepository.listHistory('teacher','payouts')).records;assert.equal(combinedPayouts.length,4);assert.equal(combinedPayouts.filter(row=>row.kind==='cleaning').length,2);assert.equal((await classManagementRepository.listHistory('teacher','lots')).records.length,4);
 await classManagementRepository.execute('teacher','plan',{id:'cleaning',version:3,groups:[[],['student1','student2'],[],[],[]],labels:classCleaning.labels,points:classCleaning.points},'native-move-cleaning-zone',now+4);
 await classManagementRepository.execute('teacher','payout',{month:'2027-03'},'native-moved-month-replay',now+5);assert.equal((await classManagementRepository.listHistory('teacher','lots')).records.length,4);
 await changeStudentMembership(classManagementRepository,'teacher','memberDelete',{uid:'student1',version:1,previousStudentNo:'00001'},'native-group-member-delete',now+6);
 classCleaning=classManagementStore.value(await classManagementStore.get(classManagementRepository.statePath)).plans.find((plan:any)=>plan.id==='cleaning');assert.deepEqual(groupsOf(classCleaning)[1],['student2']);assert.equal(classCleaning.assignments[1],'student2');assert.equal((await classManagementRepository.listHistory('teacher','payouts')).records.length,4);
 check('native cleaning groups, delegated append, combined monthly reward deduplication and peer-preserving deletion');

 const resetClass='worker-rest-reset-all-'+suffix,resetStore=new EmulatorStore(resetClass),resetRepository=new StateRepository(resetStore,resetClass),resetState=fixture(),resetPepper='synthetic-native-class-reset-pepper-'.repeat(3);
 resetState.members.push({id:'student3',studentNo:'00003',name:'Synthetic inactive reset target',role:'student',active:false,delegations:[]},{id:'student4',studentNo:'00004',name:'Synthetic deleted excluded target',role:'student',active:false,deletedAt:1,delegations:[]});
 const resetPinPath=async(studentNo:string)=>`classes/${resetClass}/pinAccounts/${await digest(resetClass+':'+studentNo)}`,resetPushPath=async(uid:string)=>`classes/${resetClass}/pushUsers/${await digest(uid)}`;
 const resetWrites:Write[]=[{path:resetRepository.statePath,value:resetState,previous:null}];
 for(const member of resetState.members.filter(member=>member.role==='student'))resetWrites.push({path:await resetPinPath(member.studentNo),value:{uid:member.id,studentNo:member.studentNo,active:true,scheme:'firebase-password-v1',salt:'d'.repeat(32),authEmail:`${member.id}@students.wooriban-2027.invalid`,version:1,createdAt:now},previous:null},{path:await resetPushPath(member.id),value:{devices:[{deviceId:'synthetic-'+member.id,token:'synthetic-token'}],updatedAt:now},previous:null});
 await resetStore.put(resetWrites);
 const oldResetSession=new StateRepository(resetStore,resetClass,{uid:'student1'});await oldResetSession.readState('student1');
 const resetInput={students:resetState.members.filter(member=>member.role==='student'&&member.deletedAt===undefined).map(member=>({uid:member.id,version:member.profileVersion??1,previousStudentNo:member.studentNo}))};
 const excludedResetAccount=resetStore.value(await resetStore.get(await resetPinPath('00004')));
 const resetResults=await Promise.all(Array.from({length:2},()=>resetAllStudentPasswords(resetRepository,'teacher',resetInput,'native-all-reset',resetPepper,now+1)));assert.equal(resetResults.filter(result=>!result.duplicate).length,1);
 const resetAfter=resetStore.value(await resetStore.get(resetRepository.statePath));
 for(const target of resetInput.students){const account=resetStore.value(await resetStore.get(await resetPinPath(target.previousStudentNo))),member=resetAfter.members.find((member:any)=>member.id===target.uid);assert.equal(account.uid,target.uid);assert.equal(account.version,2);assert.equal(account.authEmail,`${target.uid}@students.wooriban-2027.invalid`);assert.equal(account.loginRevision,member.loginRevision);assert.equal(account.active,member.active);assert.equal(await verifyStudentPinV2('0000',resetPepper,{...account,active:true},target.uid),true);assert.equal(await openStudentPin(resetClass,account,resetStore.value(await resetStore.get(await studentPinVaultPath(resetClass,target.uid))),resetPepper),'0000');assert.deepEqual(resetStore.value(await resetStore.get(await resetPushPath(target.uid))).devices,[]);}
 assert.equal(resetAfter.members.find((member:any)=>member.id==='student3').active,false);assert.deepEqual(resetStore.value(await resetStore.get(await resetPinPath('00004'))),excludedResetAccount);assert.equal(resetStore.value(await resetStore.get(await resetPushPath('student4'))).devices.length,1);
 await assert.rejects(oldResetSession.readState('student1'),/다시 로그인/);const resetRevision=resetAfter.members.find((member:any)=>member.id==='student1').loginRevision;await new StateRepository(resetStore,resetClass,{uid:'student1',loginRevision:resetRevision}).readState('student1');
 const resetAudits=(await resetRepository.listHistory('teacher','audits')).records;assert.equal(resetAudits.filter(row=>row.action==='memberPasswordsReset').length,1);assert.doesNotMatch(JSON.stringify(resetAudits),/"0000"|newPin|verifier|salt|authEmail/);
 const inactiveResetAccount=resetStore.value(await resetStore.get(await resetPinPath('00003'))),inactiveResetVault=resetStore.value(await resetStore.get(await studentPinVaultPath(resetClass,'student3'))),inactiveResetSession=new StateRepository(resetStore,resetClass,{uid:'student3',loginRevision:inactiveResetAccount.loginRevision});
 await changeStudentAccess(resetRepository,'teacher',{uid:'student3',active:true,delegations:[]},'native-reactivate-after-reset',now+2);
 const activatedResetAccount=resetStore.value(await resetStore.get(await resetPinPath('00003'))),activatedResetMember=resetStore.value(await resetStore.get(resetRepository.statePath)).members.find((member:any)=>member.id==='student3');
 assert.equal(activatedResetAccount.active,true);assert.equal(activatedResetAccount.version,inactiveResetAccount.version+1);assert.equal(activatedResetAccount.loginRevision,activatedResetMember.loginRevision);assert.notEqual(activatedResetAccount.loginRevision,inactiveResetAccount.loginRevision);assert.equal(activatedResetAccount.verifier,inactiveResetAccount.verifier);assert.equal(activatedResetAccount.salt,inactiveResetAccount.salt);assert.equal(await verifyStudentPinV2('0000',resetPepper,activatedResetAccount,'student3'),true);assert.deepEqual(resetStore.value(await resetStore.get(await studentPinVaultPath(resetClass,'student3'))),inactiveResetVault);
 await assert.rejects(inactiveResetSession.readState('student3'),/다시 로그인/);await new StateRepository(resetStore,resetClass,{uid:'student3',loginRevision:activatedResetMember.loginRevision}).readState('student3');
 assert.equal((await changeStudentAccess(resetRepository,'teacher',{uid:'student3',active:true,delegations:[]},'native-reactivate-after-reset',now+3)).duplicate,true);

 const resetBeforeFailure=resetStore.value(await resetStore.get(await resetPinPath('00001'))),missingResetPath=await resetPinPath('00002');await resetStore.request(`${resetStore.base}:commit`,{method:'POST',body:JSON.stringify({writes:[{delete:`projects/${project}/databases/(default)/documents/${missingResetPath}`}]})});
 const failureInput={students:resetStore.value(await resetStore.get(resetRepository.statePath)).members.filter((member:any)=>member.role==='student'&&member.deletedAt===undefined).map((member:any)=>({uid:member.id,version:member.profileVersion??1,previousStudentNo:member.studentNo}))};
 await assert.rejects(resetAllStudentPasswords(resetRepository,'teacher',failureInput,'native-reset-missing-account',resetPepper,now+2));assert.deepEqual(resetStore.value(await resetStore.get(await resetPinPath('00001'))),resetBeforeFailure);
 check('native atomic all-student reset, inactive reactivation, deleted boundaries, concurrent replay, vaults and old-session rejection');

 const quizBatchClass='worker-rest-quiz-batch-'+suffix,quizBatchStore=new EmulatorStore(quizBatchClass),quizBatchRepository=new StateRepository(quizBatchStore,quizBatchClass),quizBatchState=fixture();
 const quizBatchToday=kstDate(now),quizBatchDates=Array.from({length:200},(_,index)=>new Date(Date.parse(quizBatchToday+'T00:00:00Z')+index*86400000).toISOString().slice(0,10));
 const quizBatchRows=await Promise.all(quizBatchDates.map(async(date,index)=>({id:await digest('synthetic-native-quiz-'+suffix+'-'+index),date,question:`Synthetic bulk question ${index+1}`,options:['Synthetic option one','Synthetic option two','Synthetic option three','Synthetic option four'],answer:2,explanation:'Synthetic bulk explanation'})));
 quizBatchState.quizzes=[{...quizBatchRows[0],id:'synthetic-preserved-inactive',active:false,version:1,createdAt:now-1}];
 const quizBatchQueries:any[]=[],quizBatchCommitSizes:number[]=[];const nativeQuizRequest=quizBatchStore.request.bind(quizBatchStore);
 quizBatchStore.request=async(url,init={})=>{const result=await nativeQuizRequest(url,init);if(url.endsWith(':runQuery'))quizBatchQueries.push(JSON.parse(String(init.body)).structuredQuery);if(url.endsWith(':commit'))quizBatchCommitSizes.push(JSON.parse(String(init.body)).writes.length);return result;};
 await quizBatchStore.put([{path:quizBatchRepository.statePath,value:quizBatchState,previous:null}]);
 const quizBatchApprovals=await Promise.all([0,1].map(()=>quizBatchRepository.execute('teacher','quizBatch',{rows:quizBatchRows},'native-quiz-batch-200',now)));
 assert.equal(quizBatchApprovals.filter(result=>!result.duplicate).length,1);assert.equal(quizBatchCommitSizes.length,2,'The initial fixture plus one successful atomic batch commit.');assert.ok(quizBatchCommitSizes[1]<=500);
 // A concurrent retry may repeat hydration, but each attempt uses bounded date chunks.
 assert.ok(quizBatchQueries.every(query=>query.where.fieldFilter.op==='IN'&&query.where.fieldFilter.value.arrayValue.values.length<=30));assert.ok(quizBatchQueries.length<=28);
 const afterQuizBatch=quizBatchStore.value(await quizBatchStore.get(quizBatchRepository.statePath));assert.equal(afterQuizBatch.quizzes.length,0);assert.equal(afterQuizBatch._storage.counts.quizzes,201);
 const publishedBatch=(await quizBatchRepository.readState('student1')).quizzes;assert.equal(publishedBatch.length,1);assert.equal(publishedBatch[0].date,quizBatchToday);assert.equal(publishedBatch[0].answer,undefined);assert.equal(publishedBatch[0].explanation,undefined);
 await assert.rejects(quizBatchRepository.listHistory('student1','quizzes'),/권한/);
 let quizBatchCursor:string|null=null;const quizBatchHistory:any[]=[];do{const page=await quizBatchRepository.listHistory('teacher','quizzes',quizBatchCursor,50);quizBatchHistory.push(...page.records);quizBatchCursor=page.nextCursor;}while(quizBatchCursor);
 assert.equal(quizBatchHistory.length,201);assert.equal(quizBatchHistory.filter(row=>row.active).length,200);assert.equal(new Set(quizBatchHistory.map(row=>row.id)).size,201);assert.equal(quizBatchHistory.find(row=>row.id==='synthetic-preserved-inactive')?.active,false);
 const quizBatchWriteCount=quizBatchCommitSizes.length;
 const conflictingBatch={rows:[{...quizBatchRows[0],id:await digest('synthetic-native-conflicting-'+suffix)}]};await assert.rejects(quizBatchRepository.execute('teacher','quizBatch',conflictingBatch,'native-quiz-batch-conflicting',now+1),/날짜|문제|중복/);assert.equal(quizBatchCommitSizes.length,quizBatchWriteCount);
 await assert.rejects(quizBatchRepository.execute('student1','quizBatch',{rows:[quizBatchRows[0]]},'native-quiz-batch-student-denied',now+2),/교사/);assert.equal(quizBatchCommitSizes.length,quizBatchWriteCount);
 const savedQuizAudit=(await quizBatchRepository.listHistory('teacher','audits')).records.filter(row=>row.action==='quizBatch');assert.equal(savedQuizAudit.length,1);
 check('native atomic 200-question approval, bounded IN lookups, concurrent replay, preserved drafts and student answer privacy');

 console.log(JSON.stringify({ok:true,project,host,checks:14,syntheticDocuments:[...stores].reduce((count,item)=>count+item.paths.size,0),productionAccess:false}));
}catch(error){mainErrors.push(error);throw error;
}finally{
 const cleanupErrors:unknown[]=[];
 try{for(const store of stores.reverse())try{await store.clean();assert.equal(await store.get(store.scope+'private/state'),null);}catch(error){cleanupErrors.push(error);}}
 finally{globalThis.fetch=nativeFetch;}
 if(cleanupErrors.length)throw new AggregateError([...mainErrors,...cleanupErrors],'Synthetic document cleanup failed; all classes were attempted.');
 console.log('CLEANUP synthetic class documents removed and verified');
}
