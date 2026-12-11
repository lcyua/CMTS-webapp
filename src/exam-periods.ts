export type ExamPeriods={periodStart?:unknown;periodEnd?:unknown};

const isPeriod=(value:unknown):value is number=>typeof value==='number'&&Number.isInteger(value)&&value>=1&&value<=7;

/** Legacy applications can omit periods; a supplied range must be complete. */
export function validateExamPeriods(periodStart:unknown,periodEnd:unknown):{periodStart:number;periodEnd:number}|undefined {
 if(periodStart===undefined&&periodEnd===undefined)return undefined;
 if(!isPeriod(periodStart)||!isPeriod(periodEnd)||periodStart>periodEnd)throw Error('인정교시는 시작·끝을 1~7교시에서 순서대로 선택하세요.');
 return {periodStart,periodEnd};
}

export function formatExamPeriods(exam:ExamPeriods):string {
 if(!isPeriod(exam.periodStart)||!isPeriod(exam.periodEnd)||exam.periodStart>exam.periodEnd)return '미기록';
 return exam.periodStart===exam.periodEnd?`${exam.periodStart}교시`:`${exam.periodStart}~${exam.periodEnd}교시`;
}
