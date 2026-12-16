import {normalizeQuizBatchInput} from '../src/quiz-batch';
import {digest} from './credentials';
import type {ExecuteOptions,StateRepository} from './state-repository';

/** IDs belong to the teacher/class/request, never an uploaded spreadsheet cell. */
export async function submitQuizBatch(repository:StateRepository,actor:string,raw:unknown,requestKey:string,now=Date.now(),options:ExecuteOptions={}){
 if(typeof requestKey!=='string'||!/^[-A-Za-z0-9_]{1,120}$/.test(requestKey)||!Number.isSafeInteger(now)||now<0)throw Error('일괄 등록 요청을 확인하세요.');
 const input=normalizeQuizBatchInput(raw,'2020-01-01');
 const namespace=(await digest(JSON.stringify(['quiz-batch-v1',repository.classId,actor,requestKey]))).slice(0,60);
 const payload={rows:input.rows.map((row,index)=>({...row,id:namespace+index.toString(16).padStart(4,'0')}))};
 return repository.execute(actor,'quizBatch',payload,requestKey,now,options);
}
