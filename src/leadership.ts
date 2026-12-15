import type {RecordData,State} from './domain';

export type LeadershipKind='president'|'vicePresident';
export type LeadershipSelection={uid:string;points:number;roleId:string|null;version:number|null};
export type LeadershipInput={president:LeadershipSelection;vicePresident:LeadershipSelection};
const kinds:LeadershipKind[]=['president','vicePresident'];
const legacyNames:Record<LeadershipKind,readonly string[]>={president:['실장','학급 실장'],vicePresident:['부실장','학급 부실장']};
const names:Record<LeadershipKind,string>={president:'학급 실장',vicePresident:'학급 부실장'};
const generatedIds:Record<LeadershipKind,string>={president:'class-president',vicePresident:'class-vice-president'};
const identifier=(value:unknown):value is string=>typeof value==='string'&&/^[-A-Za-z0-9_]{1,300}$/.test(value);
const plain=(value:unknown):value is RecordData=>Boolean(value&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value)));
const roleVersion=(value:unknown)=>Number.isSafeInteger(value)&&Number(value)>=1&&Number(value)<=2147483646;
const points=(value:unknown)=>Number.isSafeInteger(value)&&Number(value)>=0&&Number(value)<=100000;
export function isLeadershipRole(role:RecordData):boolean{return kinds.some(kind=>role.kind===kind||role.id===generatedIds[kind]||legacyNames[kind].includes(role.name));}
function selectedRole(state:Pick<State,'roles'>,kind:LeadershipKind):RecordData|undefined{
 const explicit=state.roles.filter(role=>role.kind===kind);
 const legacy=state.roles.filter(role=>role.kind!==kind&&legacyNames[kind].includes(role.name));
 const activeLegacy=legacy.filter(role=>role.active===true);
 if(explicit.length>1||explicit.length===1&&activeLegacy.length>0||!explicit.length&&activeLegacy.length>1)throw Error(`${names[kind]} 역할이 중복되어 있습니다. 운영 데이터 편집에서 중복 역할을 사용 중지한 뒤 다시 시도하세요.`);
 const role=explicit[0]??activeLegacy[0]??[...legacy].sort((a,b)=>String(a.id).localeCompare(String(b.id)))[0];if(!role)return undefined;
 if(!identifier(role.id)||state.roles.filter(entry=>entry.id===role.id).length!==1||!roleVersion(role.version??1)||!points(role.points)||!Array.isArray(role.uids)||role.uids.length>60||role.active===true&&role.uids.length>1||role.uids.some((uid:unknown)=>!identifier(uid))||new Set(role.uids).size!==role.uids.length||role.kind!==undefined&&role.kind!==kind)throw Error(`${names[kind]} 역할 설정을 확인한 뒤 다시 불러오세요.`);
 return role;
}

/** Read existing IDs so leadership changes retain monthly payout deduplication keys. */
export function leadershipRole(state:Pick<State,'roles'>,kind:LeadershipKind):LeadershipSelection{
 if(!kinds.includes(kind))throw Error('실장 또는 부실장을 선택하세요.');
 const role=selectedRole(state,kind);
 return role?{uid:role.active===true?(role.uids[0]??''):'',points:role.points,roleId:role.id,version:role.version??1}:{uid:'',points:0,roleId:null,version:null};
}
/** Display fallback must not make a malformed legacy role catalog hide the whole app. */
export function leadershipTitle(state:Pick<State,'roles'>,uid:string):string{
 try{
  const held=kinds.filter(kind=>{const role=selectedRole(state,kind);return role?.active===true&&role.uids.includes(uid);});
  return held.length===1?(held[0]==='president'?'실장':'부실장'):'';
 }catch{return '';}
}
export function validateLeadershipInput(raw:unknown):asserts raw is LeadershipInput{
 if(!plain(raw)||Object.keys(raw).length!==2||Object.keys(raw).some(key=>!kinds.includes(key as LeadershipKind)))throw Error('실장·부실장 설정 항목을 확인하세요.');
 for(const kind of kinds){
  const selection=raw[kind];
  if(!plain(selection)||Object.keys(selection).length!==4||Object.keys(selection).some(key=>!['uid','points','roleId','version'].includes(key)))throw Error('실장·부실장 설정 항목을 확인하세요.');
  if(selection.uid!==''&&!identifier(selection.uid)||!points(selection.points))throw Error('담당 학생과 월간 포인트를 확인하세요. 포인트는 0~100000 사이의 정수입니다.');
  if(selection.roleId===null?selection.version!==null:!identifier(selection.roleId)||!roleVersion(selection.version))throw Error('역할 정보를 다시 불러온 뒤 저장하세요.');
 }
 if(raw.president.uid&&raw.president.uid===raw.vicePresident.uid)throw Error('실장과 부실장은 서로 다른 학생을 선택하세요.');
}

/** Returns an entirely validated next catalog; callers enforce teacher authorization and audit it. */
export function applyLeadership(state:Pick<State,'roles'|'members'>,raw:unknown,now=Date.now()):RecordData[]{
 validateLeadershipInput(raw);
 if(!Number.isSafeInteger(now)||now<0)throw Error('설정 저장 시간을 확인하세요.');
 const existing=new Map<LeadershipKind,RecordData|undefined>();
 for(const kind of kinds){
  const previous=selectedRole(state,kind),selection=raw[kind];existing.set(kind,previous);
  if((previous?.id??null)!==selection.roleId||(previous?(previous.version??1):null)!==selection.version)throw Error('실장·부실장 역할이 변경되었습니다. 최신 설정을 다시 불러오세요.');
  if(selection.uid&&!state.members.some(member=>member.id===selection.uid&&member.role==='student'&&member.active===true&&member.deletedAt===undefined))throw Error('활성 학생만 실장·부실장으로 지정할 수 있습니다.');
  if(!previous&&state.roles.some(role=>role.id===generatedIds[kind]))throw Error('실장·부실장 역할 ID가 다른 역할에 사용 중입니다. 운영 데이터 편집을 확인하세요.');
 }
 const result=structuredClone(state.roles);
 for(const kind of kinds){
  const previous=existing.get(kind),selection=raw[kind],uids=selection.uid?[selection.uid]:[],active=Boolean(selection.uid);
  if(previous){
   const next=result.find(role=>role.id===previous.id)!;
   if(previous.kind===kind&&previous.points===selection.points&&previous.active===active&&JSON.stringify(previous.uids)===JSON.stringify(uids))continue;
   Object.assign(next,{kind,points:selection.points,uids,active,version:(previous.version??1)+1,updatedAt:now});
  }else result.push({id:generatedIds[kind],kind,name:names[kind],points:selection.points,uids,active,version:1,createdAt:now,updatedAt:now});
 }
 return result;
}
