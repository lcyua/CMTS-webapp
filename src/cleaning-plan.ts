import type {RecordData} from './domain';

const MAX_ZONES=60,MAX_STUDENTS=60,MAX_POINTS=100000;
const uidPattern=/^[-A-Za-z0-9_]{1,300}$/;
const labelOf=(value:unknown):string=>{
 if(typeof value!=='string'||value.length>100||!value.trim()||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value))throw Error('청소구역 이름 형식 또는 길이를 확인하세요.');
 return value.trim().normalize('NFC');
};
const pointsOf=(value:unknown):number=>{
 if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0||value>MAX_POINTS)throw Error('청소구역 포인트는 0~100000 사이의 정수로 입력하세요.');
 return value;
};
const representatives=(groups:readonly string[][])=>groups.map(group=>group[0]||'');
export interface StoredCleaningGroup {uids:string[]}
// Firestore allows arrays of maps containing arrays, but rejects arrays directly nested in arrays.
const storedGroups=(groups:readonly string[][]):StoredCleaningGroup[]=>groups.map(uids=>({uids:[...uids]}));
function groupList(value:unknown):string[][]{
 if(!Array.isArray(value)||value.length>MAX_ZONES)throw Error('청소구역은 60개까지 설정할 수 있습니다.');
 let assigned=0;
 return value.map(group=>{
  if(!Array.isArray(group)||group.some(uid=>typeof uid!=='string'||!uidPattern.test(uid)))throw Error('청소구역 배정 학생 목록을 확인하세요.');
  if(group.length>MAX_STUDENTS)throw Error('청소구역 배정 학생은 60명까지 설정할 수 있습니다.');
  assigned+=group.length;if(assigned>MAX_STUDENTS)throw Error('청소구역 배정 학생은 60명까지 설정할 수 있습니다.');
  return [...group] as string[];
 });
}
function legacyAssignments(value:unknown):string[]{
 if(!Array.isArray(value)||value.length>MAX_ZONES||value.some(uid=>typeof uid!=='string'||uid!==''&&!uidPattern.test(uid)))throw Error('청소구역 배정 학생 목록을 확인하세요.');
 return [...value] as string[];
}

/** Groups are authoritative; assignments remains a first-student projection for older read clients. */
export function groupsOf(plan:RecordData):string[][]{
 if(plan.groups!==undefined){
  if(!Array.isArray(plan.groups))throw Error('청소구역 배정 학생 목록을 확인하세요.');
  // Read old in-memory/transport arrays too; every write below uses the Firestore-safe map shape.
  const groups=plan.groups.map(group=>{
   if(Array.isArray(group))return group;
   if(!group||typeof group!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(group))||Object.keys(group).length!==1||!Object.hasOwn(group,'uids'))throw Error('청소구역 배정 학생 목록을 확인하세요.');
   return group.uids;
  });
  return groupList(groups);
 }
 return legacyAssignments(plan.assignments).map(uid=>uid?[uid]:[]);
}
export function cleaningLabels(plan:RecordData):string[]{
 const groups=groupsOf(plan);
 if(plan.labels!==undefined&&(!Array.isArray(plan.labels)||plan.labels.length!==groups.length))throw Error('청소구역 이름과 구역 수를 확인하세요.');
 return groups.map((_,index)=>typeof plan.labels?.[index]==='string'&&plan.labels[index].trim()?labelOf(plan.labels[index]):`구역 ${index+1}`);
}
export function cleaningPoints(plan:RecordData):number[]{
 const groups=groupsOf(plan);
 if(plan.points===undefined)return groups.map(()=>0);
 if(!Array.isArray(plan.points)||plan.points.length!==groups.length)throw Error('청소구역 포인트와 구역 수를 확인하세요.');
 return plan.points.map(pointsOf);
}
export function cleaningHasMember(plan:RecordData,uid:string):boolean{return groupsOf(plan).some(group=>group.includes(uid));}
/** Preserve each remaining peer and compatibility projection when membership is archived. */
export function removeCleaningMember(plan:RecordData,uid:string):{groups:StoredCleaningGroup[];assignments:string[]}{
 const groups=groupsOf(plan).map(group=>group.filter(member=>member!==uid));
 return {groups:storedGroups(groups),assignments:representatives(groups)};
}

export interface CleaningPlanUpdate {
 groups:StoredCleaningGroup[];
 assignments:string[];
 labels?:string[];
 points?:number[];
}
/** The caller authorizes the editor and compares the plan version before applying these fields. */
export function updateCleaningPlan({plan,payload,teacher,members}:{plan:RecordData;payload:RecordData;teacher:boolean;members:readonly RecordData[];now?:number}):CleaningPlanUpdate{
 if(plan.kind!=='cleaning')throw Error('청소구역 배치를 확인하세요.');
 if(!payload||typeof payload!=='object'||Array.isArray(payload)||![Object.prototype,null].includes(Object.getPrototypeOf(payload))||Object.keys(payload).some(field=>!['id','version','assignments','groups','labels','points'].includes(field)))throw Error('청소구역 입력 항목을 확인하세요.');
 const beforeGroups=groupsOf(plan),beforeLabels=cleaningLabels(plan),beforePoints=cleaningPoints(plan);
 const modern=payload.groups!==undefined;
 let groups:string[][];
 if(modern){
  groups=groupList(payload.groups);
  if(payload.assignments!==undefined&&JSON.stringify(legacyAssignments(payload.assignments))!==JSON.stringify(representatives(groups)))throw Error('청소구역 배정 목록이 일치하지 않습니다. 최신 화면에서 다시 저장하세요.');
 }else{
  if(beforeGroups.some(group=>group.length>1))throw Error('여러 명이 배정된 청소구역입니다. 최신 화면에서 다시 저장하세요.');
  groups=legacyAssignments(payload.assignments).map(uid=>uid?[uid]:[]);
 }
 if(groups.length<beforeGroups.length)throw Error('기존 청소구역은 삭제할 수 없습니다.');
 if(groups.length<1||groups.length>MAX_ZONES)throw Error('청소구역은 1~60개까지 설정할 수 있습니다.');
 const appending=groups.length>beforeGroups.length;
 let labels:string[];
 if(payload.labels!==undefined){
  if(!Array.isArray(payload.labels)||payload.labels.length!==groups.length)throw Error('청소구역 이름과 배정 칸 수를 확인하세요.');
  labels=payload.labels.map(labelOf);
 }else{
  if(appending)throw Error('청소구역 추가는 이름과 함께 저장해야 합니다.');
  labels=[...beforeLabels];
 }
 if(new Set(labels).size!==labels.length)throw Error('청소구역 이름은 중복할 수 없습니다.');
 if(!teacher&&beforeLabels.some((label,index)=>labels[index]!==label))throw Error('기존 청소구역 이름은 교사만 변경할 수 있습니다.');
 let points:number[];
 if(payload.points!==undefined){
  if(!Array.isArray(payload.points)||payload.points.length!==groups.length)throw Error('청소구역 포인트와 구역 수를 확인하세요.');
  points=payload.points.map(pointsOf);
 }else points=groups.map((_,index)=>beforePoints[index]??0);
 if(!teacher&&points.some((amount,index)=>amount!==(beforePoints[index]??0)))throw Error('청소구역 포인트는 교사만 변경할 수 있습니다.');
 const active=new Set(members.filter(member=>member.role==='student'&&member.active===true&&member.deletedAt===undefined).map(member=>member.id));
 const seen=new Set<string>();
 for(const group of groups)for(const uid of group){if(seen.has(uid)||!active.has(uid))throw Error('학생 중복 또는 잘못된 청소구역 배정입니다.');seen.add(uid);}
 // Old single-assignment writes keep missing metadata missing, avoiding an unrelated migration.
 return {groups:storedGroups(groups),assignments:representatives(groups),...(modern||payload.labels!==undefined||plan.labels!==undefined||appending?{labels}:{}),...(modern||payload.points!==undefined||plan.points!==undefined||appending?{points}:{})};
}
