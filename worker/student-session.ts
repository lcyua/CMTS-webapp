import type {State} from '../src/domain';

export interface StudentSessionContext {uid:string;loginRevision?:unknown}

/** A PIN change rotates only this application's session revision, never the Auth UID. */
export class StudentSessionError extends Error {
 readonly status=401;
 constructor(){super('학생 비밀번호나 로그인 상태가 변경되었습니다. 다시 로그인하세요.');}
}

/** Compare against a freshly read class snapshot; legacy accounts have no revision yet. */
export function assertLoginRevision(state:Pick<State,'members'>|null,uid:string,claimed:unknown):void {
 const member=state?.members.find(member=>member.id===uid&&member.role==='student');
 if(member?.loginRevision!==undefined&&(typeof member.loginRevision!=='string'||!/^[a-f0-9]{64}$/.test(member.loginRevision)||typeof claimed!=='string'||member.loginRevision!==claimed))throw new StudentSessionError();
}
