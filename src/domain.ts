import {boolean,calendarDate,calendarMonth,clockTime,commandInput,id,integer,settingData,strings,text} from './validation';
import {examTimesConflict} from './exam-time';
import {applyQuizBatch} from './quiz-batch';
import {defaultExamTypes} from './exam-types';
import {updateCleaningPlan,groupsOf,cleaningLabels,cleaningPoints,cleaningHasMember,removeCleaningMember} from './cleaning-plan';
import {applyLeadership,isLeadershipRole} from './leadership';
import {pointMode,shopPointDelta} from './shop-points';
export type RecordData = Record<string, any>;
export interface State { members:RecordData[]; notices:RecordData[]; items:RecordData[]; roles:RecordData[]; allowances:RecordData[]; lots:RecordData[]; events:RecordData[]; requests:RecordData[]; quizzes:RecordData[]; attempts:RecordData[]; exams:RecordData[]; examTypes:RecordData[]; plans:RecordData[]; inbox:RecordData[]; audits:RecordData[]; payouts:RecordData[]; settings:RecordData[] }
export const tables: (keyof State)[]=['members','notices','items','roles','allowances','lots','events','requests','quizzes','attempts','exams','examTypes','plans','inbox','audits','payouts','settings'];
export const kstDate=(now=Date.now())=>new Date(now+9*3600000).toISOString().slice(0,10);
export function expiry(now:number){const d=new Date(now+9*3600000), y=d.getUTCFullYear(),m=d.getUTCMonth()+3,day=d.getUTCDate();const last=new Date(Date.UTC(y,m+1,0)).getUTCDate();return Date.UTC(y,m,Math.min(day,last)+1)-9*3600000;}
export function balance(s:State,uid:string,now=Date.now()){return {available:s.lots.filter(l=>l.uid===uid&&l.expiresAt>now).reduce((n,l)=>n+l.available,0),reserved:s.lots.filter(l=>l.uid===uid).reduce((n,l)=>n+l.reserved,0)}}
export function command(s:State,actor:string,action:string,p:RecordData,key:string,now=Date.now()){
 commandInput(action,p,key);
 const member=s.members.find(m=>m.id===actor&&m.active&&['student','teacher'].includes(m.role));if(!member)throw Error('활성 학급 계정이 필요합니다.');
 const input=JSON.stringify({action,p});
 const auditId=actor.length+'_'+actor+'_'+key;
 const previous=s.audits.find(a=>a.id===auditId||a.id===actor+'_'+key&&a.actor===actor);if(previous){if(previous.input!==input)throw Error('동일 요청 키의 입력이 다릅니다.');return;}
 const teacher=member.role==='teacher';
 const requireTeacher=()=>{if(!teacher)throw Error('교사 권한이 필요합니다.');};
 const requireStudent=()=>{if(member.role!=='student')throw Error('학생 계정으로 이용하세요.');};
 const activeStudent=(uid:string)=>s.members.some(m=>m.id===uid&&m.active&&m.role==='student');
 const add=(table:keyof State,data:RecordData,entryId=actor.length+'_'+actor+'_'+key+'_'+s[table].length)=>{s[table].push({id:entryId,...data});return entryId};
 const event=(uid:string,type:string,amount:number,reason:string,extra:RecordData={})=>{
  const eventId=add('events',{uid,type,amount,reason,at:now,...extra});
  const category=type==='grant'?(reason==='일일문제풀이'?'earn':'grant'):['approved','debit'].includes(type)?'spend':null;
  const policy=s.settings.find(x=>x.id==='notifications'),recipient=s.members.find(m=>m.id===uid&&m.active&&m.role==='student');
  if(category&&recipient&&policy?.[category]!==false&&recipient.notifications?.enabled!==false)add('inbox',{uid,title:'포인트 알림',body:reason,category,eventId,at:now,read:false});
  return eventId;
 };
 const grant=(uid:string,amount:number,reason:string,entryId:string,extra:RecordData={})=>{
  if(s.lots.some(l=>l.id===entryId))return;
  integer(amount,1,100000,'지급액');
  const eventId=event(uid,'grant',amount,reason,extra);
  add('lots',{uid,total:amount,available:amount,reserved:0,spent:0,expired:0,acquiredAt:now,expiresAt:expiry(now),eventId},entryId);
 };
 const allocate=(uid:string,amount:number,reserve:boolean)=>{
  integer(amount,0,100000,'금액');
  if(balance(s,uid,now).available<amount)throw Error('사용 가능한 포인트가 부족합니다.');
  let remaining=amount;const allocations:RecordData[]=[];
  const lots=s.lots.filter(l=>l.uid===uid&&l.expiresAt>now&&l.available>0).sort((a,b)=>a.acquiredAt-b.acquiredAt||a.id.localeCompare(b.id));
  for(const lot of lots){integer(lot.available,0,Number.MAX_SAFE_INTEGER,'포인트 잔액');integer(lot.reserved,0,Number.MAX_SAFE_INTEGER,'예약 포인트');integer(lot.spent,0,Number.MAX_SAFE_INTEGER,'사용 포인트');}
  for(const lot of lots){const amount=Math.min(remaining,lot.available);if(!amount)break;lot.available-=amount;lot[reserve?'reserved':'spent']+=amount;allocations.push({lotId:lot.id,amount});remaining-=amount;}
  return allocations;
 };
 if(action==='shop'){
  requireStudent();id(p.itemId,'품목');
  const item=s.items.find(i=>i.id===p.itemId&&i.active);if(!item)throw Error('판매 중인 품목이 아닙니다.');
  if(s.requests.filter(r=>r.uid===actor&&r.status==='pending').length>=20)throw Error('처리 대기 중인 상점 신청은 학생당 20건까지 가능합니다.');
  if(p.date!==undefined&&p.date!==''&&(!calendarDate(p.date)||p.date<kstDate(now)))throw Error('오늘 이후의 희망일을 선택하세요.');
  if(item.needDate&&(!calendarDate(p.date)||p.date<kstDate(now)))throw Error('오늘 이후의 희망일을 선택하세요.');
  const mode=pointMode(item);shopPointDelta(item);
  const allocations=mode==='spend'?allocate(actor,item.price,true):[];
  add('requests',{uid:actor,itemId:item.id,name:item.name,price:item.price,pointMode:mode,date:p.date||'',status:'pending',at:now,version:1,allocations});event(actor,mode==='spend'?'reserve':'earnRequest',mode==='spend'?-item.price:0,item.name+' 신청');
 }else if(action==='requestStatus'){
  const r=s.requests.find(r=>r.id===p.id);if(!r||r.status!=='pending'||r.version!==p.version)throw Error('이미 처리되었거나 변경된 신청입니다.');
  if(p.status==='cancelled'){if(r.uid!==actor)throw Error('본인 신청만 취소할 수 있습니다.');}else{requireTeacher();if(!['approved','rejected'].includes(p.status))throw Error('잘못된 처리 상태입니다.');}
  const mode=pointMode(r);shopPointDelta(r);
  if(!Array.isArray(r.allocations)||mode==='earn'&&r.allocations.length)throw Error('예약 포인트 기록을 확인하세요.');
  if(mode==='earn'){
   if(p.status==='approved'){
    if(!s.members.some(m=>m.id===r.uid&&m.role==='student'&&m.active&&m.deletedAt===undefined))throw Error('활성 학생에게만 포인트를 지급할 수 있습니다.');
    grant(r.uid,r.price,r.name+' 승인','shop_reward_'+r.id,{requestId:r.id});
   }else event(r.uid,p.status,0,r.name+' '+p.status,{requestId:r.id});
  }else{
   const seen=new Set<string>();let total=0;
   for(const a of r.allocations){const lot=s.lots.find(l=>l.id===a.lotId);if(!lot||lot.uid!==r.uid||seen.has(a.lotId)||!Number.isSafeInteger(a.amount)||a.amount<0||!Number.isSafeInteger(lot.reserved)||lot.reserved<a.amount)throw Error('예약 포인트 기록을 확인하세요.');seen.add(a.lotId);total+=a.amount;}
   if(total!==r.price)throw Error('예약 포인트 금액이 일치하지 않습니다.');
   for(const a of r.allocations){const lot=s.lots.find(l=>l.id===a.lotId)!;lot.reserved-=a.amount;if(p.status==='approved')lot.spent+=a.amount;else lot[lot.expiresAt>now?'available':'expired']+=a.amount;}
   event(r.uid,p.status,p.status==='approved'?0:r.price,r.name+' '+p.status,{requestId:r.id});
  }
  Object.assign(r,{status:p.status,version:r.version+1,actor,reason:p.reason||'',processedAt:now});
 }else if(action==='points'){
  requireTeacher();if(!activeStudent(p.uid))throw Error('대상 학생을 확인하세요.');text(p.reason,'지급·차감 사유',1000);
  if(!Number.isSafeInteger(p.amount)||!p.amount||Math.abs(p.amount)>100000)throw Error('정수 금액과 사유가 필요합니다.');
  if(p.amount>0)grant(p.uid,p.amount,p.reason,'point_'+actor.length+'_'+actor+'_'+key);else event(p.uid,'debit',p.amount,p.reason,{allocations:allocate(p.uid,-p.amount,false)});
 }else if(action==='payout'){
  requireTeacher();if(!calendarMonth(p.month))throw Error('기준 월이 필요합니다.');
  const roles=s.roles.filter(r=>r.active);
  // Validate every role and zone before the first grant. Cleaning points are per assigned student.
  for(const role of roles){integer(role.points,0,100000,'역할 점수');strings(role.uids,'담당 학생',60,uid=>s.members.some(m=>m.id===uid&&m.role==='student'));text(role.name,'역할 이름',100);}
  const cleaningRewards:{planId:string;uid:string;zoneIndex:number;label:string;amount:number}[]=[];
  for(const plan of s.plans.filter(plan=>plan.kind==='cleaning')){
   id(plan.id,'청소 배치');const groups=groupsOf(plan),labels=cleaningLabels(plan),points=cleaningPoints(plan);
   const assigned=groups.flat();strings(assigned,'청소 담당 학생',60,uid=>s.members.some(m=>m.id===uid&&m.role==='student'));
   groups.forEach((group,index)=>{for(const uid of group)cleaningRewards.push({planId:plan.id,uid,zoneIndex:index,label:labels[index],amount:points[index]});});
  }
  for(const role of roles)for(const uid of role.uids){const entryId=p.month+'_'+role.id+'_'+uid;if(!role.points||s.payouts.some(x=>x.id===entryId)||!activeStudent(uid))continue;grant(uid,role.points,p.month+' 역할보상: '+role.name,entryId);add('payouts',{month:p.month,uid,roleId:role.id,amount:role.points,at:now},entryId);}
  for(const reward of cleaningRewards){
   const entryId=`cleaning_${p.month}_${reward.planId.length}_${reward.planId}_${reward.uid.length}_${reward.uid}`;
   if(!reward.amount||s.payouts.some(x=>x.id===entryId)||!activeStudent(reward.uid))continue;
   grant(reward.uid,reward.amount,p.month+' 청소보상: '+reward.label,entryId);
   add('payouts',{kind:'cleaning',month:p.month,...reward,at:now},entryId);
  }
 }else if(action==='quizBatch'){
  requireTeacher();s.quizzes.push(...applyQuizBatch(s,p,now));
 }else if(action==='quiz'){
  requireStudent();const date=kstDate(now),q=s.quizzes.find(q=>q.date===date&&q.active);if(!q)throw Error('오늘의 문제가 없습니다.');
  if(![1,2,3,4].includes(p.choice))throw Error('보기를 선택하세요.');if(s.attempts.some(a=>a.id===date+'_'+actor||a.date===date&&a.uid===actor))throw Error('오늘 이미 제출했습니다.');if(q.version!==p.version)throw Error('문제가 변경되었습니다. 다시 확인하세요.');
  const correct=q.answer===p.choice;
  add('attempts',{uid:actor,date,quizId:q.id,quizVersion:q.version,choice:p.choice,correct,question:q.question,options:structuredClone(q.options),explanation:q.explanation,at:now},date+'_'+actor);
  if(q.submittedAt===undefined)q.submittedAt=now;
  if(correct)grant(actor,10,'일일문제풀이',date+'_'+actor);else event(actor,'quiz',0,'일일문제풀이');
 }else if(action==='examCatalog'){
  requireTeacher();
  const classSetting=s.settings.find(setting=>setting.id==='class');
  if(!classSetting)throw Error('학급 설정을 확인하세요.');
  if(classSetting.examCatalogRevision===1)return;
  if(classSetting.examCatalogRevision!==undefined)throw Error('지원하지 않는 시험 종목 설정 버전입니다.');
  const classVersion=integer(classSetting.version??1,1,2147483646,'학급 설정 버전');
  const desired=defaultExamTypes(),selected=new Set<string>(),knownIds=new Set<string>();
  for(const type of s.examTypes){id(type.id,'시험 종목 ID');if(knownIds.has(type.id))throw Error('중복 시험 종목 ID가 있습니다.');knownIds.add(type.id);}
  // Validate every collision before modifying the catalog, class marker or audit history.
  for(const wanted of desired){const occupied=s.examTypes.find(type=>type.id===wanted.id);if(occupied&&occupied.name!==wanted.name)throw Error('시험 종목 ID가 다른 이름으로 사용 중입니다. 교사 설정을 확인하세요.');}
  const next=s.examTypes.map(type=>structuredClone(type));
  for(const wanted of desired){
   let chosen=next.find(type=>type.id===wanted.id);
   if(!chosen)chosen=next.filter(type=>type.name===wanted.name).sort((a,b)=>a.id.localeCompare(b.id))[0];
   if(!chosen){chosen={...wanted,createdAt:now,updatedAt:now};next.push(chosen);}
   selected.add(chosen.id);
  }
  for(const type of next){const active=selected.has(type.id);if(type.active!==active){type.version=integer(type.version??1,1,2147483646,'시험 종목 버전')+1;type.updatedAt=now;type.active=active;}}
  const before=s.examTypes.map(type=>Object.fromEntries(['id','name','active','version','createdAt','updatedAt'].filter(field=>Object.hasOwn(type,field)).map(field=>[field,type[field]])));
  add('audits',{action:'examCatalogRevision',revision:1,before,at:now,actor});
  s.examTypes=next;Object.assign(classSetting,{examCatalogRevision:1,version:classVersion+1,updatedAt:now});
 }else if(action==='exam'){
  requireStudent();const type=s.examTypes.find(t=>t.id===p.typeId&&t.active);
  const hasEnd=p.end!==undefined;
  if(!type||!calendarDate(p.date)||p.date<kstDate(now)||!clockTime(p.start)||hasEnd&&(!clockTime(p.end)||p.start>=p.end))throw Error('시험 종류·날짜·시간을 확인하세요.');
  const existing=p.id?s.exams.find(e=>e.id===p.id):null;
  if(p.id&&(!existing||existing.uid!==actor||existing.status!=='pending'))throw Error('수정할 수 없는 신청입니다.');
  if(existing&&p.version!==(existing.version??1))throw Error('시험 신청이 변경되었습니다. 다시 불러오세요.');
  if(!existing&&s.exams.filter(e=>e.uid===actor&&(e.status==='pending'||e.status==='approved'&&e.date>=kstDate(now))).length>=20)throw Error('진행 중인 시험 신청은 학생당 20건까지 가능합니다.');
  if(s.exams.some(e=>e.id!==p.id&&e.uid===actor&&e.date===p.date&&['pending','approved'].includes(e.status)&&examTimesConflict(e,p)))throw Error('시간이 겹치는 신청이 있습니다.');
  const data={uid:actor,studentNo:member.studentNo,name:member.name,typeId:type.id,typeName:type.name,date:p.date,start:p.start,timeMode:hasEnd?'interval':'start',...(hasEnd?{end:p.end}:{}),...(p.periodStart!==undefined?{periodStart:p.periodStart,periodEnd:p.periodEnd}:{}),...(p.attachment!==undefined?{attachment:structuredClone(p.attachment)}:{}),status:'pending',version:existing?(existing.version??1)+1:1};
  if(existing){
   add('audits',{action:'examRevision',examId:existing.id,before:structuredClone(existing),at:now,actor});
   if(!hasEnd)delete existing.end;
   Object.assign(existing,data,{updatedAt:now});
  }else add('exams',{...data,at:now});
 }else if(action==='examStatus'){
  const exam=s.exams.find(e=>e.id===p.id);if(!exam||exam.status!=='pending')throw Error('처리할 수 없는 신청입니다.');
  if(p.status==='cancelled'){if(exam.uid!==actor)throw Error('본인 신청만 취소 가능합니다.');}else{requireTeacher();if(!['approved','rejected'].includes(p.status))throw Error('잘못된 상태입니다.');}
  if(p.version!==(exam.version??1))throw Error('시험 신청이 변경되었습니다. 다시 불러오세요.');
  Object.assign(exam,{status:p.status,version:(exam.version??1)+1,actor,reason:p.reason||'',processedAt:now});
 }else if(action==='plan'){
  const plan=s.plans.find(x=>x.id===p.id);if(!plan||(plan.kind==='seat'?(teacher||!member.delegations?.includes('seat')):(!teacher&&!member.delegations?.includes(plan.kind))))throw Error('배치 편집 권한이 없습니다.');
  if(plan.version!==p.version)throw Error('다른 사용자가 수정했습니다. 다시 불러오세요.');
  let next:RecordData;
  if(plan.kind==='cleaning')next=updateCleaningPlan({plan,payload:p,teacher,members:s.members});
  else{
   if(p.labels!==undefined||p.points!==undefined||p.groups!==undefined||!Array.isArray(p.assignments)||p.assignments.length!==plan.assignments.length)throw Error('배치 칸 수·이름을 변경할 수 없습니다.');
   const uids=p.assignments.filter(Boolean);if(new Set(uids).size!==uids.length||uids.some((uid:string)=>!activeStudent(uid)))throw Error('학생 중복 또는 잘못된 배정입니다.');
   next={assignments:[...p.assignments]};
  }
  add('audits',{action:'planRevision',planId:plan.id,before:structuredClone(plan),at:now,actor});Object.assign(plan,next,{version:plan.version+1,actor,updatedAt:now});
 }else if(action==='save'){
  requireTeacher();if(typeof p.table!=='string'||!['notices','items','roles','allowances','quizzes','examTypes','settings'].includes(p.table))throw Error('허용되지 않은 설정입니다.');
  const table=p.table as keyof State,entryId=p.id||key,old=s[table].find(x=>x.id===entryId);
  const deactivatingLeadership=table==='roles'&&old&&isLeadershipRole(old)&&p.data&&typeof p.data==='object'&&!Array.isArray(p.data)&&p.data.active===false&&Object.keys(p.data).every(field=>field==='active'||['name','points','uids','id','version','createdAt','updatedAt'].includes(field)&&JSON.stringify(p.data[field])===JSON.stringify(old[field]));
  if(table==='roles'&&old&&isLeadershipRole(old)&&!deactivatingLeadership)throw Error('실장·부실장은 학생 상태 · 실장 위임에서 수정하세요.');
  const data=deactivatingLeadership?{name:old.name,points:old.points,uids:[...old.uids],active:false}:settingData(s,table,entryId,p.data,old);
  if(table==='roles'&&!deactivatingLeadership&&isLeadershipRole({...data,id:entryId}))throw Error('실장·부실장은 학생 상태 · 실장 위임에서 수정하세요.');
  if(old&&p.version!==old.version)throw Error('설정이 변경되었습니다.');
  if(table==='quizzes'){
   // Keep the freeze after attempts move to history; legacy past questions are immutable too.
   const attempted=old&&(old.submittedAt!==undefined||old.date<kstDate(now)||s.attempts.some(a=>a.quizId===old.id||!a.quizId&&a.date===old.date));
   const content=['date','question','options','answer','explanation'];
   if(attempted&&content.some(field=>JSON.stringify(data[field])!==JSON.stringify(old[field]??(field==='explanation'?'':undefined))))throw Error('제출된 문제가 있어 내용·정답을 변경할 수 없습니다. 새 날짜의 문제를 작성하세요.');
   if((!old||old.date!==data.date)&&data.date<kstDate(now))throw Error('새 문제는 오늘 이후 날짜로 작성하세요.');
   if(!old&&s.attempts.some(a=>a.date===data.date))throw Error('이미 제출한 날짜에는 새 문제를 등록할 수 없습니다.');
   if(data.active&&s.quizzes.some(q=>q.id!==entryId&&q.active&&q.date===data.date))throw Error('같은 날짜에는 활성 문제를 하나만 등록할 수 있습니다.');
  }
  if(old)Object.assign(old,data,{id:old.id,version:old.version+1,updatedAt:now});else add(table,{...data,createdAt:now,version:1},entryId);
 }else if(action==='leadership'){
  requireTeacher();s.roles=applyLeadership(s,p,now);
 }else if(action==='memberPasswordsReset'){
  requireTeacher();const roster=s.members.filter(m=>m.role==='student'&&m.deletedAt===undefined);
  if(roster.length!==p.students.length||new Set(roster.map(m=>m.id)).size!==roster.length)throw Error('전체 학생정보가 변경되었습니다. 최신 목록을 다시 불러온 뒤 초기화하세요.');
  const updates=p.students.map((entry:RecordData)=>{
   const target=roster.find(m=>m.id===entry.uid),version=target?.profileVersion??1;
   if(!target||typeof target.active!=='boolean'||!Number.isSafeInteger(version)||version<1||version>=2147483647||entry.version!==version||entry.previousStudentNo!==target.studentNo)throw Error('전체 학생정보가 변경되었습니다. 최신 목록을 다시 불러온 뒤 초기화하세요.');
   return {target,entry,version};
  });
  for(const {target,entry,version} of updates)Object.assign(target,{profileVersion:version+1,profileUpdatedAt:now,loginRevision:entry.loginRevision});
 }else if(action==='member'||action==='memberAccess'){
  requireTeacher();boolean(p.active,'학생 활성 상태');const delegations=strings(p.delegations??[],'편집 권한',2,value=>['seat','cleaning'].includes(value));
  const m=s.members.find(m=>m.id===p.uid&&m.role==='student');if(!m)throw Error('학생이 없습니다.');if(m.deletedAt!==undefined)throw Error('삭제한 학생은 학생 관리에서 먼저 복원하세요.');
  const activeChanged=m.active!==p.active;
  if(action==='memberAccess'&&activeChanged){const version=integer(m.profileVersion??1,1,2147483646,'학생정보 버전');m.profileVersion=version+1;m.profileUpdatedAt=now;m.loginRevision=p.loginRevision;}
  m.active=p.active;m.delegations=[...delegations];
 }else if(action==='memberDelete'||action==='memberRestore'||action==='memberPassword'||action==='memberPasswordSelf'){
  if(action==='memberPasswordSelf'){requireStudent();if(p.uid!==actor)throw Error('본인 PIN만 변경할 수 있습니다.');}else requireTeacher();const target=s.members.find(m=>m.id===p.uid&&m.role==='student');if(!target)throw Error('학생이 없습니다.');
  const version=target.profileVersion??1;
  if(!Number.isSafeInteger(version)||version<1||version>=2147483647||p.version!==version||p.previousStudentNo!==target.studentNo)throw Error('학생정보가 변경되었습니다. 최신 정보를 다시 불러오세요.');
  if(action==='memberRestore'?(target.deletedAt===undefined):(target.deletedAt!==undefined))throw Error(action==='memberRestore'?'삭제 목록의 학생만 복원할 수 있습니다.':'삭제한 학생은 먼저 복원하세요.');
  if(['memberPassword','memberPasswordSelf'].includes(action)&&!target.active)throw Error('활성 학생의 비밀번호만 변경할 수 있습니다.');
  const plans=action==='memberDelete'?s.plans.filter(plan=>plan.kind==='cleaning'?cleaningHasMember(plan,target.id):plan.assignments.includes(target.id)).map(plan=>({plan,version:integer(plan.version??1,1,2147483646,'배치 버전'),before:structuredClone(plan)})):[];
  const roles=action==='memberDelete'?s.roles.filter(role=>role.uids.includes(target.id)).map(role=>({role,version:integer(role.version??1,1,2147483646,'역할 버전')})):[];
  for(const {plan,version,before} of plans){add('audits',{action:'planRevision',planId:plan.id,before,actor,at:now});if(plan.kind==='cleaning')Object.assign(plan,removeCleaningMember(plan,target.id));else plan.assignments=plan.assignments.map((uid:string)=>uid===target.id?'':uid);plan.version=version+1;plan.updatedAt=now;}
  for(const {role,version} of roles){role.uids=role.uids.filter((uid:string)=>uid!==target.id);role.version=version+1;role.updatedAt=now;}
  target.profileVersion=version+1;target.profileUpdatedAt=now;target.loginRevision=p.loginRevision;
  if(action==='memberDelete'){target.active=false;target.deletedAt=now;target.delegations=[];}
  if(action==='memberRestore'){target.active=true;delete target.deletedAt;}
 }else if(action==='memberNames'){
  requireTeacher();
  const edits=p.changes.map((change:RecordData)=>{
   const target=s.members.find(m=>m.id===change.uid&&m.role==='student');if(!target)throw Error('학생이 없습니다.');
   if(target.deletedAt!==undefined)throw Error('삭제된 학생은 복원한 뒤 이름을 수정하세요.');
   const version=target.profileVersion??1;
   if(!Number.isSafeInteger(version)||version<1||version>=2147483647||change.version!==version||change.previousStudentNo!==target.studentNo)throw Error('학생정보가 변경되었습니다. 최신 정보를 다시 불러오세요.');
   return {target,version,name:change.name.trim().normalize('NFC')};
  });
  if(edits.every(({target,name}:{target:RecordData;name:string})=>target.name===name))return;
  // Validate every submitted snapshot before changing any member in the batch.
  for(const {target,version,name} of edits)if(target.name!==name)Object.assign(target,{name,profileVersion:version+1,profileUpdatedAt:now});
 }else if(action==='memberProfile'){
  requireTeacher();const target=s.members.find(m=>m.id===p.uid&&m.role==='student');if(!target)throw Error('학생이 없습니다.');
  if(target.deletedAt!==undefined)throw Error('삭제한 학생은 먼저 복원하세요.');
  const version=target.profileVersion??1;
  if(!Number.isSafeInteger(version)||version<1||version>=2147483647||p.version!==version||p.previousStudentNo!==target.studentNo)throw Error('학생정보가 변경되었습니다. 최신 정보를 다시 불러오세요.');
  if(s.members.some(m=>m.id!==target.id&&m.role==='student'&&m.studentNo===p.studentNo))throw Error('이미 등록된 학번입니다. 비활성 학생의 학번도 중복 사용할 수 없습니다.');
  const name=p.name.trim();if(target.name===name&&target.studentNo===p.studentNo)return;
  target.name=name;target.studentNo=p.studentNo;target.profileVersion=version+1;target.profileUpdatedAt=now;
 }else if(action==='preferences'){
  boolean(p.enabled,'알림 설정');if((member.notifications?.enabled!==false)===p.enabled)return;member.notifications={...member.notifications,enabled:p.enabled};
 }else if(action==='notify'){
  requireTeacher();text(p.body,'알림 내용',2000);const selected=p.uids===undefined?[]:strings(p.uids,'발송 대상',60,activeStudent);
  const recipients=selected.length?selected:s.members.filter(m=>m.active&&m.role==='student').map(m=>m.id);
  for(const uid of recipients)if(s.members.find(m=>m.id===uid)!.notifications?.enabled!==false)add('inbox',{uid,title:'새 학급 알림이 있습니다.',body:p.body,at:now,read:false});
 }else if(action==='read'){
  const notification=s.inbox.find(n=>n.id===p.id&&n.uid===actor);if(!notification)throw Error('알림이 없습니다.');if(notification.read)return;notification.read=true;
 }
 add('audits',{actor,action,input,at:now},auditId);
}
export function visible(s:State,uid:string,now=Date.now()):State {
 const m=s.members.find(m=>m.id===uid);if(!m?.active||!['student','teacher'].includes(m.role))throw Error('계정이 비활성화되었습니다.');
 const out=structuredClone(s);
 const profileFields=['id','name','studentNo','role','active','delegations','notifications','profileVersion','profileUpdatedAt','deletedAt'];
 out.members=out.members.map(x=>{const result=Object.fromEntries((m.role==='teacher'||x.id===uid?profileFields:['id','name','role','active']).filter(field=>Object.hasOwn(x,field)).map(field=>[field,x[field]]));if(Object.hasOwn(result,'notifications'))result.notifications=typeof x.notifications?.enabled==='boolean'?{enabled:x.notifications.enabled}:{};return result;});
 if(m.role==='teacher')return out;
 for(const table of ['lots','events','requests','attempts','exams','inbox'] as const)out[table]=out[table].filter(x=>x.uid===uid);
 out.quizzes=out.quizzes.filter(q=>q.active&&q.date===kstDate(now)).map(({answer,explanation,...q})=>q);out.audits=[];out.payouts=[];return out;
}
