import test from 'node:test';import assert from 'node:assert/strict';
import {seed} from '../src/seed';import {command} from '../src/domain';import {leadershipRole,leadershipTitle} from '../src/leadership';
test('generic role creation or renaming cannot bypass the leadership editor, while exact deactivation can recover old duplicates',()=>{
 const s=seed(),before=structuredClone(s);
 for(const [id,data,version] of [['new-leader',{name:'실장',points:20,uids:['student2'],active:true},undefined],['r2',{name:'부실장',points:20,uids:['student2'],active:true},1],['class-president',{name:'다른 역할',points:20,uids:['student2'],active:true},undefined]] as const){
  assert.throws(()=>command(s,'teacher','save',{table:'roles',id,version,data},'deny-'+id),/실장·부실장/);assert.deepEqual(s,before);
 }
 s.roles.push({id:'duplicate',name:'실장',points:20,uids:['student2'],active:true,version:1});assert.equal(leadershipTitle(s,'student1'),'');assert.throws(()=>leadershipRole(s,'president'),/중복/);
 command(s,'teacher','save',{table:'roles',id:'duplicate',version:1,data:{name:'실장',points:20,uids:['student2'],active:false}},'disable-old-duplicate');
 assert.equal(leadershipRole(s,'president').uid,'student1');assert.equal(leadershipTitle(s,'student1'),'실장');
});
