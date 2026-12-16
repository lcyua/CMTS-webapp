import test from 'node:test';
import assert from 'node:assert/strict';
import {clearRejectedSession} from '../src/session-expiry';

type User={uid:string};
function deferred<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(accept=>{resolve=accept;});return {promise,resolve};}
function fixture(){
 const user:User={uid:'synthetic-student'},other:User={uid:'synthetic-other'};
 let current:User|null=user,currentToken='synthetic-old-token',reads=0,pauses=0,signOuts=0;
 const events:string[]=[];
 let tokenWork=async()=>currentToken,pauseWork=async()=>{},signOutWork=async()=>{current=null;};
 const runtime={
  currentUser:()=>current,
  currentToken:async(value:User)=>{assert.equal(value,user);reads++;events.push('token');return tokenWork();},
  pause:()=>{pauses++;events.push('pause');return pauseWork();},
  signOut:()=>{signOuts++;events.push('signOut');return signOutWork();}
 };
 return {user,other,runtime,events,setUser:(value:User|null)=>{current=value;},setToken:(value:string)=>{currentToken=value;},setTokenWork:(work:typeof tokenWork)=>{tokenWork=work;},setPause:(work:typeof pauseWork)=>{pauseWork=work;},setSignOut:(work:typeof signOutWork)=>{signOutWork=work;},get reads(){return reads;},get pauses(){return pauses;},get signOuts(){return signOuts;},get current(){return current;}};
}

test('the exact rejected session pauses delivery and signs out',async()=>{
 const f=fixture();assert.equal(await clearRejectedSession(f.user,'synthetic-old-token',f.runtime),true);
 assert.deepEqual(f.events,['token','pause','signOut']);assert.equal(f.current,null);assert.equal(f.signOuts,1);
});

test('a different account, same-UID replacement user or missing captured session is never cleared',async()=>{
 for(const replacement of [{uid:'synthetic-other'},{uid:'synthetic-student'},null]){
  const f=fixture();f.setUser(replacement);
  assert.equal(await clearRejectedSession(f.user,'synthetic-old-token',f.runtime),false);
  assert.equal(f.reads,0);assert.equal(f.pauses,0);assert.equal(f.signOuts,0);assert.equal(f.current,replacement);
 }
 const f=fixture();assert.equal(await clearRejectedSession(null,'synthetic-old-token',f.runtime),false);
 for(const token of [undefined,''])assert.equal(await clearRejectedSession(f.user,token,f.runtime),false);
 assert.equal(f.reads,0);assert.equal(f.signOuts,0);
});

test('a newer token on the same user survives a delayed 401 response',async()=>{
 const f=fixture();f.setToken('synthetic-new-token');
 assert.equal(await clearRejectedSession(f.user,'synthetic-old-token',f.runtime),false);
 assert.equal(f.reads,1);assert.equal(f.pauses,0);assert.equal(f.signOuts,0);assert.equal(f.current,f.user);
});

test('an account change while rechecking the token prevents all cleanup',async()=>{
 const f=fixture(),token=deferred<string>();f.setTokenWork(()=>token.promise);
 const result=clearRejectedSession(f.user,'synthetic-old-token',f.runtime);
 f.setUser(f.other);token.resolve('synthetic-old-token');
 assert.equal(await result,false);assert.equal(f.pauses,0);assert.equal(f.signOuts,0);assert.equal(f.current,f.other);
});

test('unresolved push cleanup never delays sign-out and cleanup failures are contained',async()=>{
 const f=fixture(),pause=deferred<void>();f.setPause(()=>pause.promise);
 assert.equal(await clearRejectedSession(f.user,'synthetic-old-token',f.runtime),true);
 assert.equal(f.signOuts,1);assert.equal(f.current,null);pause.resolve();
 for(const asynchronous of [false,true]){
  const g=fixture();g.setPause(asynchronous?async()=>{throw Error('Synthetic pause rejection');}:()=>{throw Error('Synthetic pause exception');});
  assert.equal(await clearRejectedSession(g.user,'synthetic-old-token',g.runtime),true);assert.equal(g.signOuts,1);
 }
});

test('token lookup and sign-out failures do not replace the original API error',async()=>{
 const f=fixture();f.setTokenWork(async()=>{throw Error('Synthetic token failure');});
 assert.equal(await clearRejectedSession(f.user,'synthetic-old-token',f.runtime),false);assert.equal(f.pauses,0);assert.equal(f.signOuts,0);
 const g=fixture();g.setSignOut(async()=>{throw Error('Synthetic sign-out failure');});
 assert.equal(await clearRejectedSession(g.user,'synthetic-old-token',g.runtime),false);assert.equal(g.signOuts,1);
});

test('a synchronous account change during pause still cannot sign out the new account',async()=>{
 const f=fixture();f.setPause(async()=>{f.setUser(f.other);});
 assert.equal(await clearRejectedSession(f.user,'synthetic-old-token',f.runtime),false);
 assert.equal(f.signOuts,0);assert.equal(f.current,f.other);
});
