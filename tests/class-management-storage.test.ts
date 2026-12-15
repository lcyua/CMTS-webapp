import {test} from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../src/seed';
import {balance,expiry,type State,type RecordData} from '../src/domain';
import {groupsOf} from '../src/cleaning-plan';
import {leadershipRole} from '../src/leadership';
import {Store,Conflict,encode,decode,type Document} from '../worker/store';
import {HISTORY_TABLES,StateRepository,type Write} from '../worker/state-repository';
import {changeStudentMembership} from '../worker/student-membership';
import {resetAllStudentPasswords} from '../worker/student-password-reset';
import {verifyStudentPinV2} from '../worker/student-password';
import {openStudentPin,studentPinVaultPath} from '../worker/student-pin-vault';
import {digest} from '../worker/credentials';

/** Synthetic Firestore contract fixture; every transport method is in memory. */
class MemoryStore extends Store {
 docs=new Map<string,Document>();queries:string[]=[];version=0;conflicts=0;commits=0;writes:Write[][]=[];beforeCommit:(()=>void)|undefined;reads:string[]=[];
 constructor(state:State){super('demo-class-portal',async()=>'test-only');this.set('classes/test/private/state',state);}
 set(path:string,value:unknown){
  const encoded=encode(value);
  const check=(node:any):void=>{if(node.arrayValue)for(const child of node.arrayValue.values||[]){assert.equal(Object.hasOwn(child,'arrayValue'),false,'Synthetic Firestore contract rejects arrays directly inside arrays.');check(child);}if(node.mapValue)for(const child of Object.values(node.mapValue.fields||{}))check(child);};
  check(encoded);const document={name:`projects/demo-class-portal/databases/(default)/documents/${path}`,fields:encoded.mapValue.fields,updateTime:String(++this.version)};this.docs.set(path,document);
 }
 override async get(path:string){this.reads.push(path);return structuredClone(this.docs.get(path)||null);}
 override async getMany(paths:string[]){return Promise.all(paths.map(path=>this.get(path)));}
 override async put(writes:Write[]){
  const hook=this.beforeCommit;this.beforeCommit=undefined;hook?.();
  if(this.conflicts>0){this.conflicts--;throw new Conflict();}
  for(const write of writes){const current=this.docs.get(write.path);if(write.previous?current?.updateTime!==write.previous.updateTime:!!current)throw new Conflict();}
  for(const write of writes)this.set(write.path,write.value);this.commits++;this.writes.push(structuredClone(writes));
 }
 override async request(url:string,init:RequestInit={}){
  assert.ok(url.endsWith(':runQuery'));const parent=url.slice(this.base.length+1,-':runQuery'.length),q=JSON.parse(String(init.body)).structuredQuery;
  const collection=`${parent}/${q.from[0].collectionId}/`;this.queries.push(collection);let documents=[...this.docs.entries()].filter(([path])=>path.startsWith(collection)&&!path.slice(collection.length).includes('/')).map(([,doc])=>doc);
  const field=(doc:Document,path:string)=>path==='__name__'?doc.name:path.split('.').reduce((v:any,k)=>v?.[k],this.value(doc));
  const compare=(a:Document,b:Document)=>{for(const order of q.orderBy){const av=field(a,order.field.fieldPath),bv=field(b,order.field.fieldPath);if(av===bv)continue;const n=av>bv?1:-1;return order.direction==='DESCENDING'?-n:n;}return 0;};
  if(q.where){const f=q.where.fieldFilter,v=decode(f.value);documents=documents.filter(doc=>{const actual=field(doc,f.field.fieldPath);return f.op==='EQUAL'?actual===v:f.op==='GREATER_THAN'?actual>v:f.op==='GREATER_THAN_OR_EQUAL'?actual>=v:f.op==='IN'?v.includes(actual):false;});}
  documents.sort(compare);
  if(q.startAt){const values=q.startAt.values.map((v:any)=>'referenceValue'in v?v.referenceValue:decode(v));documents=documents.filter(doc=>{for(let i=0;i<q.orderBy.length;i++){const actual=field(doc,q.orderBy[i].field.fieldPath);if(actual===values[i])continue;return q.orderBy[i].direction==='DESCENDING'?actual<values[i]:actual>values[i];}return false;});}
  return Response.json(documents.slice(0,q.limit).map(document=>({document})));
 }
 main(){return this.value(this.docs.get('classes/test/private/state')!) as State&{_storage:any};}
 records(table:string){return [...this.docs.entries()].filter(([path])=>path.startsWith(`classes/test/history_${table}/`)).map(([,doc])=>this.value(doc).record);}
}

const statePath='classes/test/private/state',pepper='synthetic-class-management-pepper-'.repeat(3);
const pinPath=async(no:string)=>`classes/test/pinAccounts/${await digest('test:'+no)}`;
const registryPath=async(uid:string)=>`classes/test/pushUsers/${await digest(uid)}`;
function fixture():State{
 const state=seed();for(const table of HISTORY_TABLES)state[table]=[];state.roles=[];
 state.members.find(member=>member.id==='student2')!.delegations=['cleaning'];
 state.members.push({id:'student3',studentNo:'01103',name:'Synthetic Inactive',role:'student',active:false,delegations:[]},{id:'student4',studentNo:'01104',name:'Synthetic Deleted',role:'student',active:false,deletedAt:1,delegations:[]});
 return state;
}
const owned=(store:MemoryStore,table:string,uid:string)=>[...store.docs.entries()].filter(([path])=>path.startsWith(`classes/test/members/${uid}/history_${table}/`)).map(([,doc])=>store.value(doc).record);
const snapshot=(state:State)=>({students:state.members.filter(member=>member.role==='student'&&member.deletedAt===undefined).map(member=>({uid:member.id,version:member.profileVersion??1,previousStudentNo:member.studentNo}))});
async function credentials(store:MemoryStore){
 for(const member of store.main().members.filter(member=>member.role==='student')){
  store.set(await pinPath(member.studentNo),{uid:member.id,studentNo:member.studentNo,active:true,scheme:'firebase-password-v1',salt:member.id==='student1'?'a'.repeat(32):member.id==='student2'?'b'.repeat(32):'c'.repeat(32),authEmail:`${member.id}@students.wooriban-2027.invalid`,version:1,createdAt:100});
  store.set(await registryPath(member.id),{devices:[{deviceId:'synthetic-'+member.id,token:'synthetic-token'}],updatedAt:100});
 }
}

test('cleaning group storage preserves peers, delegated appended points and teacher-only point edits through deletion',async()=>{
 const now=Date.now(),store=new MemoryStore(fixture()),repository=new StateRepository(store,'test');await credentials(store);
 await repository.execute('teacher','plan',{id:'cleaning',version:1,groups:[['student1','student2'],[],[],[]],labels:['Front','Back','Hall','Windows'],points:[15,5,0,0]},'multi-zone',now);
 let plan=store.main().plans.find(plan=>plan.id==='cleaning')!;assert.deepEqual(plan.groups,[{uids:['student1','student2']},{uids:[]},{uids:[]},{uids:[]}]);assert.deepEqual(groupsOf(plan),[['student1','student2'],[],[],[]]);assert.deepEqual(plan.assignments,['student1','','','']);assert.deepEqual(plan.points,[15,5,0,0]);
 await repository.execute('student2','plan',{id:'cleaning',version:2,groups:[['student1','student2'],[],[],[],[]],labels:['Front','Back','Hall','Windows','New delegated zone']},'delegated-zone',now+1);
 plan=store.main().plans.find(plan=>plan.id==='cleaning')!;assert.deepEqual(plan.points,[15,5,0,0,0]);assert.equal(plan.labels[4],'New delegated zone');
 const commits=store.commits;
 await assert.rejects(repository.execute('student2','plan',{id:'cleaning',version:3,groups:groupsOf(plan),labels:plan.labels,points:[99,5,0,0,0]},'forged-point',now+2),/교사/);
 await assert.rejects(repository.execute('student1','plan',{id:'cleaning',version:3,groups:groupsOf(plan),labels:plan.labels},'ordinary-zone',now+2),/권한/);assert.equal(store.commits,commits);
 await changeStudentMembership(repository,'teacher','memberDelete',{uid:'student1',version:1,previousStudentNo:'01101'},'remove-cleaning-peer',now+3);
 plan=store.main().plans.find(plan=>plan.id==='cleaning')!;assert.deepEqual(groupsOf(plan),[['student2'],[],[],[],[]]);assert.deepEqual(plan.assignments,['student2','','','','']);assert.deepEqual(plan.points,[15,5,0,0,0]);
 const beforeAudit=store.records('audits').filter(row=>row.action==='planRevision').at(-1)!;assert.deepEqual(groupsOf(beforeAudit.before)[0],['student1','student2']);
});

test('monthly cleaning and leader rewards commit together and do not repay after concurrent replay or movement',async()=>{
 const now=Date.now(),store=new MemoryStore(fixture()),repository=new StateRepository(store,'test');
 await repository.execute('teacher','plan',{id:'cleaning',version:1,groups:[['student1','student2'],[],[],[]],labels:['Shared','Back','Hall','Windows'],points:[10,99,0,0]},'reward-zones',now);
 const leaders={president:{uid:'student1',points:30,roleId:null,version:null},vicePresident:{uid:'student2',points:20,roleId:null,version:null}};
 await assert.rejects(repository.execute('student2','leadership',leaders,'forbidden-leaders',now),/교사/);
 await repository.execute('teacher','leadership',leaders,'select-leaders',now+1);
 const month='2027-03',payout={month};
 const outcomes=await Promise.allSettled(['monthly-one','monthly-two'].map(key=>repository.execute('teacher','payout',payout,key,now+2)));
 assert.ok(outcomes.every(result=>result.status==='fulfilled'));
 assert.deepEqual(balance(await repository.readState('student1'),'student1',now),{available:40,reserved:0});assert.deepEqual(balance(await repository.readState('student2'),'student2',now),{available:30,reserved:0});
 const lots=store.records('lots');assert.equal(lots.length,4);assert.ok(lots.every(lot=>lot.expiresAt===expiry(now+2)));assert.equal(store.records('payouts').length,4);assert.equal(store.records('payouts').filter(row=>row.kind==='cleaning').length,2);
 assert.deepEqual(owned(store,'lots','student1'),lots.filter(row=>row.uid==='student1'));assert.equal(store.main()._storage.balances.student1[String(expiry(now+2))].available,40);
 const commits=store.commits;assert.equal((await repository.execute('teacher','payout',payout,'monthly-one',now+3)).duplicate,true);assert.equal(store.commits,commits);
 await repository.execute('teacher','plan',{id:'cleaning',version:2,groups:[[],['student1','student2'],[],[]],labels:['Shared','Back','Hall','Windows'],points:[10,99,0,0]},'move-after-payout',now+4);
 await repository.execute('teacher','payout',payout,'same-month-moved',now+5);assert.equal(store.records('lots').length,4);assert.equal(store.records('payouts').length,4);
 await repository.execute('teacher','payout',{month:'2027-04'},'next-month',now+6);assert.equal(store.records('lots').length,8);
 assert.deepEqual(balance(await repository.readState('student1'),'student1',now),{available:169,reserved:0});assert.deepEqual(balance(await repository.readState('student2'),'student2',now),{available:149,reserved:0});
 const copied=store.main();assert.equal(leadershipRole(copied,'president').uid,'student1');assert.equal(leadershipRole(copied,'vicePresident').uid,'student2');
});

test('all-student reset atomically rotates current accounts, vaults and sessions while leaving deleted members and teachers intact',async()=>{
 const now=Date.now(),store=new MemoryStore(fixture()),repository=new StateRepository(store,'test');await credentials(store);
 const before=structuredClone(store.main()),deletedAccount=structuredClone(store.value(await store.get(await pinPath('01104')))),input=snapshot(before),oldSession=new StateRepository(store,'test',{uid:'student1'});
 await oldSession.readState('student1');await resetAllStudentPasswords(repository,'teacher',input,'all-reset',pepper,now);
 assert.equal(store.commits,1);assert.ok(store.writes[0].length<500);assert.equal(store.writes[0].filter(write=>write.path.includes('/pinAccounts/')).length,3);assert.equal(store.writes[0].filter(write=>write.path.includes('/studentPinVault/')).length,3);
 for(const target of input.students){
  const account=store.value(await store.get(await pinPath(target.previousStudentNo))),member=store.main().members.find(member=>member.id===target.uid)!;
  assert.equal(account.uid,target.uid);assert.equal(account.studentNo,target.previousStudentNo);assert.equal(account.authEmail,`${target.uid}@students.wooriban-2027.invalid`);assert.equal(account.version,2);assert.equal(account.scheme,'pin-hmac-v2');assert.equal(account.loginRevision,member.loginRevision);assert.equal(member.profileVersion,2);
  assert.equal(account.active,member.active);assert.equal(await verifyStudentPinV2('0000',pepper,{...account,active:true},target.uid),true);assert.equal(await verifyStudentPinV2('2468',pepper,{...account,active:true},target.uid),false);
  assert.equal(await openStudentPin('test',account,store.value(await store.get(await studentPinVaultPath('test',target.uid))),pepper),'0000');assert.deepEqual(store.value(await store.get(await registryPath(target.uid))).devices,[]);
 }
 assert.equal(store.main().members.find(member=>member.id==='student3')!.active,false);assert.deepEqual(store.main().members.find(member=>member.id==='teacher'),before.members.find(member=>member.id==='teacher'));assert.deepEqual(store.main().plans,before.plans);assert.deepEqual(store.main().roles,before.roles);
 assert.deepEqual(store.value(await store.get(await pinPath('01104'))),deletedAccount);assert.equal(store.value(await store.get(await registryPath('student4'))).devices.length,1);
 assert.doesNotMatch(JSON.stringify(store.writes[0].filter(write=>!write.path.includes('/pinAccounts/')&&!write.path.includes('/studentPinVault/'))),/"0000"|newPin|verifier|salt|authEmail/);
 await assert.rejects(oldSession.readState('student1'),/다시 로그인/);const member=store.main().members.find(member=>member.id==='student1')!;await new StateRepository(store,'test',{uid:'student1',loginRevision:member.loginRevision}).readState('student1');
 const commits=store.commits;assert.equal((await resetAllStudentPasswords(repository,'teacher',{students:[...input.students].reverse()},'all-reset',pepper,now+1)).duplicate,true);assert.equal(store.commits,commits);
});

test('incomplete or missing reset snapshots and failures in private effects never partially reset the class',async()=>{
 for(const mode of ['subset','missing-account','stale-version','deleted-target','failure'] as const){
  const store=new MemoryStore(fixture()),repository=new StateRepository(store,'test');await credentials(store);const input=snapshot(store.main());
  if(mode==='subset')input.students.pop();if(mode==='missing-account')store.docs.delete(await pinPath('01102'));if(mode==='stale-version')input.students[1].version=2;if(mode==='deleted-target')input.students.push({uid:'student4',version:1,previousStudentNo:'01104'});
  const before=structuredClone(store.docs);
  await assert.rejects(resetAllStudentPasswords(repository,'teacher',input,'reset-'+mode,pepper,Date.now(),mode==='failure'?{plan:()=>{throw Error('Synthetic reset effect failure');}}:{}));
  assert.equal(store.commits,0,mode);assert.deepEqual(store.docs,before,mode);
 }
 const store=new MemoryStore(fixture()),repository=new StateRepository(store,'test');await credentials(store);const reads=store.reads.length;
 await assert.rejects(resetAllStudentPasswords(repository,'student1',snapshot(store.main()),'student-reset',pepper),/교사/);assert.equal(store.commits,0);assert.ok(store.reads.slice(reads).every(path=>!path.includes('/pinAccounts/')));
});

test('a class reset revalidates the full roster after CAS conflicts before any credential commit',async()=>{
 for(const race of ['version','new-student'] as const){
  const store=new MemoryStore(fixture()),repository=new StateRepository(store,'test');await credentials(store);const input=snapshot(store.main()),accounts=[...store.docs.entries()].filter(([path])=>path.includes('/pinAccounts/'));
  store.beforeCommit=()=>{const current=store.main();if(race==='version')current.members.find(member=>member.id==='student1')!.profileVersion=2;else current.members.push({id:'student5',studentNo:'01105',name:'Concurrent synthetic student',role:'student',active:true});store.set(statePath,current);};
  await assert.rejects(resetAllStudentPasswords(repository,'teacher',input,'reset-race-'+race,pepper));assert.equal(store.commits,0);
  for(const [path,account] of accounts)assert.deepEqual(store.docs.get(path),account);assert.equal([...store.docs.keys()].filter(path=>path.includes('/studentPinVault/')).length,0);
 }
});

test('the maximum 60-student reset fits one Firestore commit without changing identity or active states',async()=>{
 const state=fixture();state.members=state.members.filter(member=>member.role==='teacher');
 for(let index=0;index<60;index++)state.members.push({id:'synthetic'+index,studentNo:String(10000+index),name:'Synthetic '+index,role:'student',active:index%3!==0,profileVersion:1});
 const store=new MemoryStore(state),repository=new StateRepository(store,'test');await credentials(store);const input=snapshot(state);
 await resetAllStudentPasswords(repository,'teacher',input,'maximum-reset',pepper,Date.now());assert.equal(store.commits,1);assert.ok(store.writes[0].length<=500);assert.equal(store.writes[0].filter(write=>write.path.includes('/pinAccounts/')).length,60);assert.equal(store.writes[0].filter(write=>write.path.includes('/studentPinVault/')).length,60);assert.equal(store.writes[0].filter(write=>write.path.includes('/pushUsers/')).length,60);
 assert.deepEqual(store.main().members.map(member=>[member.id,member.active]),state.members.map(member=>[member.id,member.active]));
});
