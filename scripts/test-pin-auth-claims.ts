/** Local Auth Emulator only: verify custom-token session claims survive refresh. */
import assert from 'node:assert/strict';
import {generateKeyPair,SignJWT,decodeJwt} from 'jose';

const project='demo-pin-auth',host=process.env.FIREBASE_AUTH_EMULATOR_HOST;
if(!host||!/^(127\.0\.0\.1|localhost):[1-9]\d{0,4}$/.test(host))throw Error('An explicit loopback Auth Emulator is required.');
if(process.env.GCLOUD_PROJECT&&process.env.GCLOUD_PROJECT!==project)throw Error('Only demo-pin-auth is supported.');
const base=`http://${host}`,nativeFetch=globalThis.fetch;
globalThis.fetch=(async(input,init)=>{
 const url=typeof input==='string'?input:input instanceof URL?input.href:input.url;
 if(!url.startsWith(base+'/'))throw Error('This test refuses non-loopback access.');
 return nativeFetch(input,{...init,redirect:'error'});
}) as typeof fetch;
const uid='synthetic-pin-claims-'+crypto.randomUUID();
let cleanupToken:string|undefined;
try{
 const {privateKey}=await generateKeyPair('RS256');
 const revision='a'.repeat(64);
 const custom=await new SignJWT({uid,claims:{loginRevision:revision}}).setProtectedHeader({alg:'RS256'}).setIssuer('synthetic@demo-pin-auth.iam.gserviceaccount.com').setSubject('synthetic@demo-pin-auth.iam.gserviceaccount.com').setAudience('https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit').setIssuedAt().setExpirationTime('5m').sign(privateKey);
 const signed=await fetch(base+'/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=synthetic',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});
 assert.equal(signed.status,200);const result=await signed.json() as {idToken:string;refreshToken:string};cleanupToken=result.idToken;
 assert.equal(decodeJwt(result.idToken).loginRevision,revision);
 const refreshed=await fetch(base+'/securetoken.googleapis.com/v1/token?key=synthetic',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'refresh_token',refresh_token:result.refreshToken})});
 assert.equal(refreshed.status,200);const next=await refreshed.json() as {id_token:string};
 assert.equal(decodeJwt(next.id_token).loginRevision,revision);
 console.log(JSON.stringify({ok:true,project,customClaimPreservedOnRefresh:true,productionAccess:false}));
}finally{
 try{
  if(cleanupToken){const cleanup=await fetch(base+'/identitytoolkit.googleapis.com/v1/accounts:delete?key=synthetic',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({idToken:cleanupToken})});assert.ok(cleanup.ok);}
 }finally{globalThis.fetch=nativeFetch;}
}
