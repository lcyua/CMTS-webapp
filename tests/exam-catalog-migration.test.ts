import test from 'node:test';
import assert from 'node:assert/strict';
import {command} from '../src/domain';
import {defaultExamTypes} from '../src/exam-types';
import {seed} from '../src/seed';
import {Store,encode,type Document} from '../worker/store';
import {StateRepository} from '../worker/state-repository';

function legacy(){
 const state=seed();state.examTypes=[{id:'itq',name:'ITQ',active:true,version:3},{id:'com',name:'컴퓨터활용능력',active:true,version:4}];
 state.exams=[{id:'historical',uid:'student1',typeId:'itq',typeName:'ITQ',date:'2026-01-01',status:'approved'}];
 return state;
}

test('teacher catalog rollout adds the eight requested certifications while preserving account identity and history',()=>{
 const state=legacy(),before=structuredClone(state),classBefore=structuredClone(state.settings.find(setting=>setting.id==='class')!);
 command(state,'teacher','examCatalog',{},'catalog-rollout',1000);
 const requested=defaultExamTypes(),active=state.examTypes.filter(type=>type.active);
 assert.deepEqual(active.map(type=>type.name),requested.map(type=>type.name));assert.equal(active.length,8);
 assert.deepEqual(state.examTypes.find(type=>type.id==='itq'),{...before.examTypes[0],active:false,version:4,updatedAt:1000});
 assert.deepEqual(state.examTypes.find(type=>type.id==='com'),{...before.examTypes[1],active:false,version:5,updatedAt:1000});
 for(const type of active){assert.equal(type.version,1);assert.equal(type.createdAt,1000);}
 assert.deepEqual(state.members,before.members);assert.deepEqual(state.exams,before.exams);
 const settings=state.settings.find(setting=>setting.id==='class')!;
 assert.equal(settings.examCatalogRevision,1);assert.equal(settings.version,classBefore.version+1);
 assert.deepEqual(state.audits.find(audit=>audit.action==='examCatalogRevision')?.before,before.examTypes);
 assert.equal(state.audits.find(audit=>audit.action==='examCatalog')?.input,JSON.stringify({action:'examCatalog',p:{}}));
});

test('catalog rollout requires a teacher and accepts no client-controlled catalog fields',async()=>{
 for(const actor of ['student1','student2']){
  const state=legacy(),before=structuredClone(state);assert.throws(()=>command(state,actor,'examCatalog',{},'student'),/교사/);assert.deepEqual(state,before);
 }
 const state=legacy(),before=structuredClone(state);
 for(const payload of [{version:1},{examTypes:defaultExamTypes()},{examCatalogRevision:1}])assert.throws(()=>command(state,'teacher','examCatalog',payload,'forged'),/허용되지/);
 assert.deepEqual(state,before);
 const reads:string[]=[];
 class RoleStore extends Store {
  constructor(){super('demo-catalog',async()=>{throw Error('No outbound access');});}
  override async get(path:string):Promise<Document|null>{reads.push(path);assert.equal(path,'classes/test/private/state');return {name:'projects/demo-catalog/databases/(default)/documents/'+path,fields:encode(state).mapValue.fields,updateTime:'1'};}
 }
 await assert.rejects(new StateRepository(new RoleStore(),'test').execute('student1','examCatalog',{},'repository-role'),/교사/);
 assert.deepEqual(reads,['classes/test/private/state']);
});

test('existing IDs and names are retained and duplicate names choose one deterministic active record',()=>{
 const state=legacy(),wanted=defaultExamTypes();
 state.examTypes.push({id:'z-existing-electrical',name:wanted[0].name,active:false,version:5},{id:'a-existing-electrical',name:wanted[0].name,active:false,version:7},{...wanted[1],active:false,version:2});
 const before=structuredClone(state.examTypes);
 command(state,'teacher','examCatalog',{},'reuse',2000);
 assert.equal(state.examTypes.filter(type=>type.name===wanted[0].name&&type.active).length,1);
 assert.equal(state.examTypes.find(type=>type.id==='a-existing-electrical')?.active,true);
 assert.equal(state.examTypes.find(type=>type.id==='a-existing-electrical')?.version,8);
 assert.equal(state.examTypes.find(type=>type.id==='z-existing-electrical')?.active,false);
 assert.equal(state.examTypes.some(type=>type.id===wanted[0].id),false);
 assert.equal(state.examTypes.find(type=>type.id===wanted[1].id)?.version,3);
 for(const old of before){const current=state.examTypes.find(type=>type.id===old.id)!;assert.equal(current.name,old.name);}
});

test('an occupied canonical ID, malformed version or missing class settings fails before all mutations',()=>{
 const broken=[
  (state:ReturnType<typeof legacy>)=>state.examTypes.push({id:defaultExamTypes()[7].id,name:'다른 종목',active:true,version:1}),
  (state:ReturnType<typeof legacy>)=>{state.examTypes[1].version=2147483647;},
  (state:ReturnType<typeof legacy>)=>{state.settings=state.settings.filter(setting=>setting.id!=='class');},
  (state:ReturnType<typeof legacy>)=>{state.settings.find(setting=>setting.id==='class')!.examCatalogRevision=2;},
 ];
 for(const corrupt of broken){const state=legacy();corrupt(state);const before=structuredClone(state);assert.throws(()=>command(state,'teacher','examCatalog',{},'invalid'));assert.deepEqual(state,before);}
});

test('retry and later logins never overwrite post-rollout teacher choices or add another catalog revision',()=>{
 const state=legacy();command(state,'teacher','examCatalog',{},'once',1000);const same=structuredClone(state);
 command(state,'teacher','examCatalog',{},'once',2000);assert.deepEqual(state,same);
 const selected=state.examTypes.find(type=>type.id===defaultExamTypes()[0].id)!;selected.active=false;selected.version++;
 state.examTypes.push({id:'teacher-custom',name:'교사가 추가한 종목',active:true,version:1});
 const changed=structuredClone(state);command(state,'teacher','examCatalog',{},'later-login',3000);assert.deepEqual(state,changed);
});

test('class JSON settings preserve the readonly rollout marker but cannot create or alter it',()=>{
 const state=legacy();command(state,'teacher','examCatalog',{},'rollout',1000);
 const original=structuredClone(state.settings.find(setting=>setting.id==='class')!);
 command(state,'teacher','save',{table:'settings',id:'class',version:original.version,data:{...original,className:'새 학급명'}},'class-edit',2000);
 const saved=state.settings.find(setting=>setting.id==='class')!;assert.equal(saved.className,'새 학급명');assert.equal(saved.examCatalogRevision,1);
 const before=structuredClone(state);
 assert.throws(()=>command(state,'teacher','save',{table:'settings',id:'class',version:saved.version,data:{...saved,examCatalogRevision:0}},'alter-marker'),/변경할 수 없습니다/);
 assert.deepEqual(state,before);
 const fresh=legacy(),classSetting=fresh.settings.find(setting=>setting.id==='class')!;
 assert.throws(()=>command(fresh,'teacher','save',{table:'settings',id:'class',version:classSetting.version,data:{...classSetting,examCatalogRevision:1}},'forge-marker'),/변경할 수 없습니다/);
 assert.equal(fresh.settings.find(setting=>setting.id==='class')!.examCatalogRevision,undefined);
 const shop=state.settings.find(setting=>setting.id==='shop')!;
 assert.throws(()=>command(state,'teacher','save',{table:'settings',id:'shop',version:shop.version,data:{message:'notice',examCatalogRevision:1}},'unrelated-marker'),/허용되지/);
});
