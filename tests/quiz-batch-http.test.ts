import test from 'node:test';
import assert from 'node:assert/strict';
import {exportJWK,exportPKCS8,generateKeyPair,SignJWT} from 'jose';
import worker from '../worker/index';
import {decode,encode} from '../worker/store';
import {HISTORY_TABLES} from '../worker/state-repository';
import {seed} from '../src/seed';
import {kstDate} from '../src/domain';

/** Every identity, question, key, document and network response is synthetic. */
test('bulk quiz HTTP approves200 atomically, rejects invalid whole batches and hides future answers from students',async()=>{
 const originalFetch=globalThis.fetch,originalError=console.error;
 const {privateKey,publicKey}=await generateKeyPair('RS256',{extractable:true});
 const jwk={...await exportJWK(publicKey),kid:'quiz-batch-fixture-key',alg:'RS256',use:'sig'};
 const project='demo-quiz-batch-http',classId='fixture-class',origin='https://quiz-fixture.example';
 const prefix=`projects/${project}/databases/(default)/documents/`,statePath=`classes/${classId}/private/state`;
 type Doc={fields:Record<string,any>;updateTime:string};
 const docs=new Map<string,Doc>(),reads:string[]=[],logs:unknown[][]=[];
 const queryWidths:number[]=[],commitSizes:number[]=[];
 let version=0,commits=0,fetchCalls=0,queries=0,rejectNextCommit=false;
 const set=(path:string,value:unknown)=>docs.set(prefix+path,{fields:encode(value).mapValue.fields,updateTime:String(++version)});
 const get=(path:string)=>{const value=docs.get(prefix+path);return value?decode({mapValue:{fields:value.fields}}):null;};
 const decoded=(document:Doc)=>decode({mapValue:{fields:document.fields}});
 const snapshot=()=>JSON.stringify([...docs.entries()].sort(([a],[b])=>a.localeCompare(b)));
 const rowsOf=(table:string)=>[...docs.entries()].filter(([path])=>path.includes(`/history_${table}/`)&&!path.includes('/members/')).map(([,doc])=>decoded(doc).record);
 const fixture=()=>{docs.clear();const s=seed();for(const table of HISTORY_TABLES)s[table]=[];set(statePath,s);};
 fixture();
 const authUsers=new Map(['teacher','student1','student2','outsider'].map(uid=>[uid,{localId:uid,validSince:'0',disabled:false}]));
 console.error=(...values)=>{logs.push(values);};
 globalThis.fetch=async(input,init)=>{
  fetchCalls++;const url=String(input);
  if(url==='https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')return Response.json({keys:[jwk]});
  if(url==='https://oauth2.googleapis.com/token')return Response.json({access_token:'synthetic-quiz-oauth',expires_in:3600});
  if(url===`https://identitytoolkit.googleapis.com/v1/projects/${project}/accounts:lookup`){const uid=JSON.parse(String(init?.body)).localId[0];return Response.json({users:authUsers.has(uid)?[authUsers.get(uid)]:[]});}
  if(!url.startsWith('https://firestore.googleapis.com/'))throw Error('Synthetic fixture refuses unexpected outbound request: '+url.split('?')[0]);
  if(url.endsWith(':runQuery')){
   queries++;const q=JSON.parse(String(init?.body)).structuredQuery,parent=url.slice(url.indexOf('projects/'),-':runQuery'.length),collection=`${parent}/${q.from[0].collectionId}/`;
   let matches=[...docs.entries()].filter(([name])=>name.startsWith(collection)&&!name.slice(collection.length).includes('/')).map(([name,doc])=>({name,...doc}));
   const field=(doc:typeof matches[number],path:string):any=>path==='__name__'?doc.name:path.split('.').reduce((value:any,key)=>value?.[key],decoded(doc));
   function match(doc:typeof matches[number],where:any):boolean{
    if(where.compositeFilter)return where.compositeFilter.op==='AND'?where.compositeFilter.filters.every((filter:any)=>match(doc,filter)):where.compositeFilter.filters.some((filter:any)=>match(doc,filter));
    const filter=where.fieldFilter,value=decode(filter.value),actual=field(doc,filter.field.fieldPath);
    if(filter.op==='IN'){queryWidths.push(value.length);return value.includes(actual);}
    return filter.op==='EQUAL'?actual===value:filter.op==='GREATER_THAN_OR_EQUAL'?actual>=value:filter.op==='GREATER_THAN'?actual>value:filter.op==='LESS_THAN_OR_EQUAL'?actual<=value:filter.op==='LESS_THAN'?actual<value:false;
   }
   if(q.where)matches=matches.filter(doc=>match(doc,q.where));
   // An empty collection still needs to expose an IN width for boundary assertions.
   const widths=(where:any):void=>{if(where?.compositeFilter)where.compositeFilter.filters.forEach(widths);else if(where?.fieldFilter?.op==='IN')queryWidths.push(decode(where.fieldFilter.value).length);};widths(q.where);
   matches.sort((a,b)=>{for(const order of q.orderBy||[]){const av=field(a,order.field.fieldPath),bv=field(b,order.field.fieldPath);if(av===bv)continue;const sign=av>bv?1:-1;return order.direction==='DESCENDING'?-sign:sign;}return 0;});
   if(q.startAt){const values=q.startAt.values.map((value:any)=>'referenceValue'in value?value.referenceValue:decode(value));matches=matches.filter(doc=>{for(let i=0;i<q.orderBy.length;i++){const actual=field(doc,q.orderBy[i].field.fieldPath);if(actual===values[i])continue;return q.orderBy[i].direction==='DESCENDING'?actual<values[i]:actual>values[i];}return false;});}
   return Response.json(matches.slice(0,q.limit).map(document=>({document})));
  }
  if(url.endsWith(':batchGet')){const {documents}=JSON.parse(String(init?.body));reads.push(...documents);return Response.json(documents.map((name:string)=>{const doc=docs.get(name);return doc?{found:{name,...doc}}:{missing:name};}).reverse());}
  if(url.endsWith(':commit')){
   const {writes}=JSON.parse(String(init?.body));
   if(rejectNextCommit){rejectNextCommit=false;return Response.json({error:{status:'UNAVAILABLE'}},{status:503});}
   for(const write of writes){const name=write.update?.name||write.verify||write.delete,previous=docs.get(name),condition=write.currentDocument;if(condition&&(condition.exists===false?!!previous:condition.updateTime&&condition.updateTime!==previous?.updateTime))return Response.json({error:{status:'FAILED_PRECONDITION'}},{status:400});}
   for(const write of writes){if(write.verify)continue;const name=write.update?.name||write.delete;if(write.delete)docs.delete(name);else docs.set(name,{fields:write.update.fields,updateTime:String(++version)});}
   commits++;commitSizes.push(writes.length);return Response.json({});
  }
  const name=url.slice(url.indexOf('projects/'));reads.push(name);const doc=docs.get(name);return doc?Response.json({name,...doc}):Response.json({},{status:404});
 };
 const env={FIREBASE_PROJECT_ID:project,CLASS_ID:classId,ALLOWED_ORIGINS:origin,FIREBASE_WEB_API_KEY:'synthetic-public-key',FIREBASE_SERVICE_ACCOUNT:JSON.stringify({project_id:project,client_email:'synthetic-quiz@example.invalid',private_key:await exportPKCS8(privateKey)}),STUDENT_PIN_PEPPER:'synthetic-quiz-only-pepper-'.repeat(3)};
 const token=async(uid:string)=>new SignJWT({auth_time:Math.floor(Date.now()/1000)}).setProtectedHeader({alg:'RS256',kid:jwk.kid}).setIssuer(`https://securetoken.google.com/${project}`).setAudience(project).setSubject(uid).setIssuedAt().setExpirationTime('5m').sign(privateKey);
 async function request(route:string,uid:string|null,body:Record<string,unknown>,from=origin){const headers:Record<string,string>={'Content-Type':'application/json',Origin:from};if(uid)headers.Authorization='Bearer '+await token(uid);return worker.fetch(new Request('https://synthetic-quiz-api.example/'+route,{method:'POST',headers,body:JSON.stringify({classId,...body})}),env);}
 const batch=(uid:string|null,p:unknown,key:string=crypto.randomUUID())=>request('quizBatch',uid,{p,key});
 const portal=(uid:string|null,action:string,p:object={},key:string=crypto.randomUUID())=>request('portal',uid,{action,p,key,clientVersion:2});
 const today=kstDate(),day=(offset:number)=>{const value=new Date(today+'T00:00:00Z');value.setUTCDate(value.getUTCDate()+offset);return value.toISOString().slice(0,10);};
 const row=(offset:number)=>({date:day(offset),question:'Synthetic question '+offset,options:['Synthetic A','Synthetic B','Synthetic C','Synthetic D'],answer:2,explanation:'Synthetic private explanation '+offset});
 const full={rows:Array.from({length:200},(_,index)=>row(index))};
 try{
  // Read-only access failures must never inspect quiz history or mutate any document.
  let before=snapshot(),commitsBefore=commits,readsBefore=reads.length;
  assert.equal((await batch(null,full,'anonymous')).status,401);
  assert.equal((await batch('student1',full,'student')).status,400);
  assert.equal((await batch('outsider',full,'outsider')).status,400);
  assert.equal(snapshot(),before);assert.equal(commits,commitsBefore);
  assert.ok(reads.slice(readsBefore).every(path=>!path.includes('/history_quizzes/')&&!path.includes('/history_attempts/')));
  assert.equal((await request('quizBatch','teacher',{classId:'different-class',p:full,key:'wrong-class'})).status,403);
  assert.equal((await request('quizBatch','teacher',{p:full,key:'wrong-origin'},'https://other.example')).status,403);
  assert.equal((await portal('teacher','quizBatch',{rows:full.rows.map((r,index)=>({...r,id:String(index).padStart(64,'0')}))},'internal-command')).status,400);
  assert.equal(commits,commitsBefore);assert.equal(snapshot(),before);

  // Each malformed row invalidates the complete request, including a valid prefix.
  const invalidInputs:unknown[]=[
   {rows:[row(0),{...row(1),id:'a'.repeat(64)}]},
   {rows:[row(0),{...row(1),active:true}]},
   {rows:[row(0),{...row(1),date:day(-1)}]},
   {rows:[row(0),{...row(1),date:day(0)}]},
   {rows:[row(0),{...row(1),answer:5}]},
   {rows:[row(0),{...row(1),options:['only one']}]},
   {rows:Array.from({length:201},(_,index)=>row(index))},
   {rows:[]},
   {rows:[row(0)],unknown:'forbidden'}
  ];
  for(const [index,p] of invalidInputs.entries()){const response=await batch('teacher',p,'invalid-'+index);assert.equal(response.status,400,JSON.stringify(await response.clone().json()));assert.equal(snapshot(),before);assert.equal(commits,commitsBefore);}
  const tooLarge=await worker.fetch(new Request('https://synthetic-quiz-api.example/quizBatch',{method:'POST',headers:{Origin:origin},body:'x'.repeat(600*1024+1)}),env);assert.equal(tooLarge.status,413);assert.equal(snapshot(),before);
  const largeRows={rows:Array.from({length:200},(_,index)=>({...row(index),question:'q'.repeat(2000),explanation:'e'.repeat(700)}))};
  assert.equal((await batch('teacher',largeRows,'normalized-too-large')).status,400);assert.equal(snapshot(),before);

  // The final backend commit is atomic: an upstream failure cannot save a prefix.
  rejectNextCommit=true;assert.equal((await batch('teacher',full,'retry-after-failure')).status,503);assert.equal(snapshot(),before);assert.equal(commits,commitsBefore);
  const fetchBefore=fetchCalls,queryBefore=queries;
  const approved=await batch('teacher',full,'retry-after-failure');assert.equal(approved.status,200,JSON.stringify(await approved.clone().json()));assert.deepEqual(await approved.json(),{ok:true});assert.equal(approved.headers.get('Cache-Control'),'no-store');assert.equal(commits,commitsBefore+1,'All200 and their receipt share one commit');
  assert.ok(fetchCalls-fetchBefore<=40,'200 rows must fit within the free Worker subrequest budget');assert.ok(queries-queryBefore<=16,'Existing dates are checked in bounded IN queries rather than200 individual requests');assert.ok(queryWidths.every(width=>width<=30));assert.ok(commitSizes.at(-1)!<=500);
  const saved=rowsOf('quizzes');assert.equal(saved.length,200);assert.equal(new Set(saved.map(value=>value.id)).size,200);assert.ok(saved.every(value=>value.active===true&&value.version===1));assert.equal(get(statePath)._storage.counts.quizzes,200);
  const successfulSnapshot=snapshot();assert.equal((await batch('teacher',full,'retry-after-failure')).status,200);assert.equal(snapshot(),successfulSnapshot);assert.equal(commits,commitsBefore+1);
  assert.equal((await batch('teacher',{rows:[{...full.rows[0],question:'Different same-key content'}]},'retry-after-failure')).status,400);assert.equal(snapshot(),successfulSnapshot);
  assert.equal((await batch('teacher',full,'new-key-conflicting-dates')).status,400);assert.equal(snapshot(),successfulSnapshot);

  const student=await portal('student1','readState');assert.equal(student.status,200);const studentState:any=await student.json();assert.equal(studentState.quizzes.length,1);assert.equal(studentState.quizzes[0].date,today);assert.equal(studentState.quizzes[0].question,'Synthetic question0'.replace('question0','question 0'));assert.equal(Object.hasOwn(studentState.quizzes[0],'answer'),false);assert.equal(Object.hasOwn(studentState.quizzes[0],'explanation'),false);assert.deepEqual(studentState.audits,[]);assert.deepEqual(studentState.payouts,[]);
  assert.equal((await portal('student1','readHistory',{table:'quizzes',limit:25})).status,400);
  const teacher=await portal('teacher','readState');assert.equal(teacher.status,200);assert.ok((await teacher.json() as any).quizzes.some((value:any)=>value.answer===2));

  // An existing inactive quiz is retained; an existing attempt freezes its date.
  fixture();const legacy=get(statePath);legacy.quizzes=[{id:'inactive-kept',...row(20),active:false,version:1,createdAt:1}];set(statePath,legacy);
  const coexist=await batch('teacher',{rows:[row(20)]},'coexist-inactive');assert.equal(coexist.status,200,JSON.stringify(await coexist.clone().json()));assert.ok(rowsOf('quizzes').some(value=>value.id==='inactive-kept'&&value.active===false));assert.equal(rowsOf('quizzes').filter(value=>value.active).length,1);
  fixture();const attempted=get(statePath);attempted.attempts=[{id:'attempt-today',uid:'student1',date:today,quizId:'already-submitted',choice:2,correct:true,at:Date.now()}];set(statePath,attempted);before=snapshot();commitsBefore=commits;
  assert.equal((await batch('teacher',{rows:[row(1),row(0)]},'attempted-date')).status,400);assert.equal(snapshot(),before);assert.equal(commits,commitsBefore);
  assert.ok(reads.every(path=>!path.includes('/pinAccounts/')&&!path.includes('/studentPinVault/')),'Quiz approval never accesses student credentials');
  assert.doesNotMatch(JSON.stringify(logs),/Synthetic question|Synthetic private explanation|synthetic-quiz-only-pepper/,'Server errors contain stage metadata only');
 }finally{globalThis.fetch=originalFetch;console.error=originalError;}
});
