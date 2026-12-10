export interface RejectedSessionRuntime<User> {
 currentUser:()=>User|null;
 currentToken:(user:User)=>Promise<string>;
 pause:()=>Promise<unknown>;
 signOut:()=>Promise<unknown>;
}

/** Clear only the exact session rejected by a protected API's 401 response. */
export async function clearRejectedSession<User>(expectedUser:User|null,expectedToken:string|undefined,runtime:RejectedSessionRuntime<User>):Promise<boolean>{
 if(!expectedUser||typeof expectedToken!=='string'||!expectedToken)return false;
 try{
  if(runtime.currentUser()!==expectedUser)return false;
  const token=await runtime.currentToken(expectedUser);
  if(runtime.currentUser()!==expectedUser||token!==expectedToken)return false;
  // Local push cleanup must not delay sign-out and accidentally catch a later login.
  try{void runtime.pause().catch(()=>{});}catch{}
  if(runtime.currentUser()!==expectedUser)return false;
  await runtime.signOut();return true;
 }catch{return false;}
}
