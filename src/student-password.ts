export type StudentPasswordInput={uid:string;version:number;previousStudentNo:string;newPin:string};

/** Teacher reset input is separate from student self-service input. */
export function validateStudentPasswordInput(value:unknown):asserts value is StudentPasswordInput{
 if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw Error('학생 비밀번호 변경 입력을 확인하세요.');
 const input=value as Record<string,unknown>;
 if(Object.keys(input).length!==4||Object.keys(input).some(field=>!['uid','version','previousStudentNo','newPin'].includes(field)))throw Error('학생 비밀번호 변경 항목을 확인하세요.');
 if(typeof input.uid!=='string'||!/^[-A-Za-z0-9_]{1,300}$/.test(input.uid)||!Number.isSafeInteger(input.version)||Number(input.version)<1||Number(input.version)>2147483646||typeof input.previousStudentNo!=='string'||!/^\d{1,30}$/.test(input.previousStudentNo))throw Error('학생정보를 다시 불러온 뒤 비밀번호를 변경해 주세요.');
 if(typeof input.newPin!=='string'||!/^\d{4}$/.test(input.newPin))throw Error('새 비밀번호는 숫자 4자리로 입력해 주세요.');
}

export type OwnStudentPasswordInput={currentPin:string;newPin:string};
/** Student identity and profile version are always derived by the authenticated server. */
export function validateOwnStudentPasswordInput(value:unknown):asserts value is OwnStudentPasswordInput{
 if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw Error('PIN 변경 입력을 확인하세요.');
 const input=value as Record<string,unknown>;
 if(Object.keys(input).length!==2||Object.keys(input).some(field=>!['currentPin','newPin'].includes(field)))throw Error('PIN 변경 항목을 확인하세요.');
 if(typeof input.currentPin!=='string'||!/^\d{4}$/.test(input.currentPin))throw Error('현재 PIN은 숫자 4자리로 입력해 주세요.');
 if(typeof input.newPin!=='string'||!/^\d{4}$/.test(input.newPin))throw Error('새 PIN은 숫자 4자리로 입력해 주세요.');
 if(input.currentPin===input.newPin)throw Error('현재 PIN과 다른 새 PIN을 입력해 주세요.');
}
