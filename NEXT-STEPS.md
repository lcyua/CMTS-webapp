## 일일문제 Excel 200문제 일괄 승인

**새 서버 배포·공개 검사 완료 / 최신 Hosting ZIP PC 실행 대기**

- 교사 문제풀이와 설정의 일일 문제 편집에 Excel(.xlsx)/CSV 파일 선택, 200문제 전체 날짜·보기·정답·해설 미리보기, ‘전체 N문제 승인·저장’을 추가했습니다. Excel/CSV 템플릿과 기존 한 문제 초안 불러오기도 유지합니다. 첫 번째 시트만 읽고 수식 셀·201문제·잘못된 머리글은 거부합니다.
- 날짜 빈칸은 선택한 시작일부터 하루 한 문제씩 배치하고 명시한 날짜는 유지합니다. 한 행이라도 잘못됐거나 기존 활성 문제·제출 기록 날짜와 겹치면 전체를 저장하지 않습니다. 승인 후에는 각 출제 날짜에 학생에게 표시합니다.
- 교사 전용 /quizBatch가 최대 200문제와 영수증/감사/집계를 한 commit으로 저장합니다. 행별 개별 저장 요청을 반복하지 않으며, 날짜 IN30 묶음으로 기본 14쿼리입니다. 정규화 내용512KiB/전송600KiB 이하, 같은 요청 재시도·자정 이후 영수증 확인·동시 승인 중복을 방어합니다.
- 검증 **348/348** 단위·합성 HTTP, TypeScript·운영 빌드·Worker strict·Functions 빌드 통과. 실제 Firestore Emulator **14/14**, 합성 문서 **1,570개** 삭제·재확인, productionAccess:false입니다. 실제 Chromium의 합성 Excel200 업로드·오류행 차단·일괄 승인·날짜 충돌·기존 단일 초안·학생 정답/미래 문제 비공개 **7개 흐름** 통과,390px overflow없음·JS error0입니다.
- 일반 XLSX의 Content Types 기본 bin MIME 선언을 매크로로 오인하지 않도록 실제 매크로 파트/Override만 검사했습니다. Node/브라우저의 SheetJS 모듈 형식 차이도 처리하여 다운로드 템플릿과 실제200행 Excel 읽기를 확인했습니다.
- 소스 `2df3d64d1eeddbcd3c75b2eb4fd4dcdc7a215f3d`, Worker `079528fb-a814-4e54-95e9-c23944176081`, 시작1ms입니다. `--keep-vars`로 기존 비밀값·푸시·cron을 유지했습니다. 공개 검사 **10/10**, health configured=true·quizBatch=1·기존 기능 유지, 익명 quizBatch/전체초기화/개별변경/PIN/state401·외부Origin403·preflight204·no-store를 확인했습니다.
- 최신 `wooriban-quiz-batch-200.zip`: 339700바이트·17파일, SHA-256 `4bd34b0d5655453ed8048a2813bb3a665b702a5131382dd4291ecdfc674f9926`, main `index-8xRGWF4y.js`입니다. 파일 해시·새 서버 확인 후 고정 프로젝트 Hosting만 배포하며 이전 모든 기능도 포함합니다.
- [비공개 Drive ZIP](https://drive.google.com/file/d/1U9p4LRST-rPPXkpUahZ8r-AdDVjDwkiK/view?usp=drivesdk) 저장 뒤 크기·SHA-256 일치, owner sh191412@gmail.com 한 명·shared=false를 확인했습니다. 실제 학생정보·원본 문제은행·PIN 전달 파일·서버 키·Functions는 ZIP에 없습니다.
- Firebase CLI 승인 계정이 없어 PC에서 `deploy-windows.cmd` 또는 `bash deploy-mac-linux.sh` 실행이 필요합니다. 현재 운영 Hosting은 여전히 `index-pr6mPPnL.js`여서 새 학급 관리·일괄 문제 화면은 미반영입니다. 최신 ZIP 하나가 이전 청소/임원/PIN/상점 수정까지 모두 포함합니다. 사용자 배포 완료와 새 파일 반영 확인 후 완료 기록합니다.
- 운영 학생정보/PIN/원본 문제은행을 조회하거나 실제 문제를 승인하지 않았습니다. 상세: [문제은행](docs/QUIZ-BANK.md).

## 2026-12-15 청소 다중 배정·임원 보상·전체 PIN 초기화

**새 서버 배포·공개 검사 완료 / 최신 Hosting ZIP PC 실행 대기**

- 한 청소구역에 여러 학생을 배정하고, 교사만 학생 1명당 월간 포인트를 수정합니다. 청소 관리 위임 학생은 배정과 새 구역 추가를 할 수 있으며 기존 이름·포인트는 바꿀 수 없습니다. 새 학생 추가 구역은 0 P입니다. 저장은 Firestore 호환 `groups:[{uids:[...]}]`이며 기존 대표 assignments를 유지하고 오래된 화면의 다중 배정 덮어쓰기를 거부합니다.
- 실장·부실장 체크박스와 각각 월간 포인트를 추가했습니다. 직책과 좌석/청소 권한은 별도입니다. 기존 역할 ID·지급 이력을 보존합니다.
- 사용자 최종 지시에 따라 교사가 ‘월간 청소·역할 보상 일괄 지급’을 누르면 청소 배정 학생과 실장·부실장 등 활성 역할을 함께 지급합니다. 0 P·비활성 학생은 건너뛰고 동일 월 청소 보상은 구역을 옮겨도 같은 학생/배치에 중복 지급하지 않습니다. 자동 지급은 없습니다.
- 교사 전용 전체 비밀번호 0000 초기화 버튼은 삭제되지 않은 전체 학생(비활성 포함)의 검증기·암호화 보관·세션·푸시 등록을 한 번에 저장합니다. 실제 초기화는 버튼 확인 시에만 실행하며, 배포·로그인·새로고침에서 호출하지 않습니다. 운영 계정/PIN을 초기화하지 않았습니다.
- 비활성→0000 초기화→재활성화 후 로그인되도록 활성 변경과 로그인 매핑/세션을 원자적으로 동기화했습니다. 권한만 수정하면 자격증명에 접근하지 않습니다.
- 검증 **323/323** 단위·합성 HTTP, TypeScript·운영 빌드·Worker strict·Functions 빌드 통과. 실제 Firestore Emulator **13/13**, 합성 문서 **1,365개** 삭제·재확인, productionAccess:false입니다. 전체 Chromium UI **8/8**, 390px overflow없음·JS error0이고 청소 컴포넌트 별도 5개도 통과했습니다.
- 이전 미완료 Emulator 로그는 nested array 오류가 있었으며, 새 저장 형식과 활성 매핑 수정 뒤 `/workspace/work/class-management-emulator-final.log`에서 최종 성공을 확인했습니다. 실제 학생정보/PIN/잔액을 조회하거나 변경하지 않았습니다.
- 소스 `76cc1a3bc35fc04bd99b9d9e2a1fc378a9d61810`, Worker `580ec4dc-bf55-4ed1-8c94-4f495106524e`, 시작 1ms입니다. 기존 비밀값·푸시·cron을 `--keep-vars`로 유지했습니다. 공개 검사 **9/9**: health configured=true·classManagement=1·기존 기능 유지, no-store, 익명 전체 초기화/개별 변경/PIN 조회/state401·외부 Origin403·preflight204입니다. 실제 학생 초기화·보상·활성 변경을 실행하지 않았습니다.
- 최신 `wooriban-class-management-2026-12-15.zip`: 332509바이트·18파일, SHA-256 `23866f27660b6125c60e7f5decef343a3d20f77d09c899781a2f50968cf1dc8d`, main `index-biU9qBNa.js`입니다. 파일·새 서버 확인 후 고정 프로젝트의 Hosting만 배포합니다. 이전 모든 학생/상점/PIN 수정도 포함합니다.
- [비공개 Drive ZIP](https://drive.google.com/file/d/1lQbyAZLcPJsmrKOil7pgz1QeqZZY_jkk/view?usp=drivesdk) 저장 후 크기·SHA-256 일치, owner sh191412@gmail.com 한 명·shared=false를 확인했습니다. 학생정보·PIN 전달 파일·서버 키·Functions는 포함하지 않습니다.
- Firebase CLI에 승인된 계정이 없어 화면은 PC의 `deploy-windows.cmd` 또는 `bash deploy-mac-linux.sh` 실행이 필요합니다. 현재 실제 Hosting은 앞선 상점 버전 `index-pr6mPPnL.js`이며 11개 runtime 파일의 SHA-256이 12-14 ZIP과 일치합니다. 새 학급 관리 화면은 아직 미반영으로, 사용자 배포 완료와 새 파일 반영 확인 후 완료 기록합니다.
- 상세 운영: [학급 관리](docs/CLASS-MANAGEMENT.md).

## 2026-12-14 학생 포인트 화면·상점 소모/획득

**상점 서버·Hosting 실제 반영 확인 완료 (12-15 공개 파일 검사)**

- 학생 ‘포인트’에서 지급항목 탭/내용을 없애고 본인 잔액·예약·변동 내역을 바로 표시합니다. 교사 지급항목/개별 지급·차감은 유지합니다.
- 교사 상점 편집·설정의 상점 편집에 소모/획득 단일 선택과 부호 입력을 넣었습니다. 소모 `-100 P`, 획득 `+100 P`를 품목·신청·과거 내역에 일관되게 표시합니다. 저장 성공 때 편집창을 닫고 실패 때 입력을 유지합니다.
- 소모는 기존 예약/승인/반려 흐름을 유지합니다. 획득은 신청 때 지급하지 않으며 교사 승인 시 신청 당시 금액을 한 번 지급합니다. 승인일 기준 3개월 만료, 활성 학생만 지급, 중복 승인·임의 금액/종류 입력을 차단합니다.
- 기존 price 양수와 pointMode 없는 항목/신청은 기존 소모형으로 해석합니다. 저장 price는 크기를 유지하고 pointMode로 방향을 구분합니다. 배포 중 실제 상점·명단·PIN·잔액을 재작성하지 않습니다. 상세: [포인트 운영](docs/POINTS.md).
- 단위/HTTP **280/280**, TypeScript·운영 빌드·Worker strict·Functions 호환 빌드 통과. 실제 로컬 Firestore **11/11**, 합성 문서 **1,292개** 삭제·재확인. Chromium 가상 전체 UI **8/8**: 양방향 입력/편집·학생 지급항목 제거·신청 예약·승인 지급·신청 후 품목 수정·반려 반환·이력 부호·390px overflow없음·JS error0입니다. 실제 학생정보·PIN·잔액은 조회/변경하지 않았습니다.
- 소스 `2eafc6170c158a11ee4aaf794c28492572941f01`, Worker `d1210a47-6975-41c8-83bf-d15afb9f441c`, 시작 1ms입니다. `--keep-vars`로 기존 비밀값·푸시·cron을 유지했습니다. 공개 검사 **8/8**, health configured=true·shopPointModes=1·기존 PIN/사진/푸시 기능 유지, no-store·익명 보호 API 401·외부 Origin 403·preflight204입니다.
- 새 `wooriban-shop-points-2026-12-14.zip`: 326454바이트·18파일, SHA-256 `6d57b027cd1a9f9167eb1a6b1721b1e8b76c1a5e29a58230f3575fe8d90679f1`, main `index-pr6mPPnL.js`입니다. 파일 해시·새 shopPointModes 서버를 확인한 후 Hosting만 고정 프로젝트로 배포합니다. 이전 학생/PIN 수정도 포함합니다.
- [비공개 Drive ZIP](https://drive.google.com/file/d/1x8X9mYSvXHvD59qhKK_tgfxwUTFCclHy/view?usp=drivesdk) 저장 후 크기·SHA-256 일치, owner sh191412@gmail.com 한 명·shared=false를 확인했습니다. 학생정보·PIN·서버 키·Functions는 ZIP에 없습니다.
- Firebase CLI는 승인된 계정이 없어 PC의 `deploy-windows.cmd` 또는 `bash deploy-mac-linux.sh` 실행이 필요합니다. 현재 실제 Hosting main은 `index-DdiFKZae.js`로 이전 화면입니다. 사용자의 Deploy complete와 원격 새 파일 일치를 확인한 후 화면 배포 완료로 기록합니다. 실제 운영 항목·금액·학생 잔액은 변경하지 않았습니다.

## 2026-12-11 학생 본인 PIN 변경·교사 현재 PIN 확인

**새 서버·최신 Hosting 배포 반영 확인 완료**

- 학생 ‘설정 → 내 PIN 변경’에서 현재 PIN을 검증하고 새 PIN을 두 번 입력합니다. 본인 UID는 서버가 결정하며 성공하면 기존 세션을 폐기하고 새 PIN으로 다시 로그인합니다. 늦은 응답이 새 계정·토큰을 로그아웃시키지 않습니다.
- 교사 ‘설정 → 학생 관리 → 현재 PIN 보기’는 선택한 활성 학생 한 명만 20초 표시합니다. 창 이동·숨김·학생정보 변경 시 지우며 조회자·대상·시각·확인 가능 여부만 비공개 감사 기록으로 남깁니다.
- 원래 PIN 원문은 복구하지 않습니다. 새 화면의 교사 조회 가능 안내와 `capturePin:true`가 있는 다음 성공 로그인, 교사 선택 변경, 학생 본인 변경부터 암호화 보관합니다. 기존 자동로그인·새로고침은 수집하지 않습니다. 아직 미보관이면 ‘아직 확인할 수 없음’으로 표시합니다.
- AES-256-GCM·무작위 IV와 기존 서버 pepper에서 용도 분리한 HKDF 키를 사용합니다. private `studentPinVault`만 암호문을 보관하며 class/member/history/audit/receipt/공개 ZIP/localStorage에 PIN 원문을 넣지 않습니다. 기존 계정·PIN 18개 재발급·기존 전달 파일/비밀번호 열 조회·실제 학생 PIN 조회·변경은 실행하지 않았습니다.
- 검증: 단위·합성 HTTP **267/267**, TypeScript·운영 빌드·Worker strict·Functions 호환 빌드 통과. 실제 로컬 Firestore **10/10**, 합성 문서 **1,263개** 삭제·재확인. Chromium 전체 앱 **11/11**과 PIN 컴포넌트 **8/8**, 649/390px overflow없음·JS error0입니다. 운영 학생정보 접근 없이 검증했습니다.
- 소스 `4e315b2`, 운영 Worker `76465dad-1047-46c2-8d24-06ccbd0b8734`, 시작 1ms, 기존 비밀값·푸시·cron을 `--keep-vars`로 유지했습니다. 공개 검사 **8/8**: health configured=true·studentSelfPassword=1·pinView=1·push=true, no-store, 익명 state/teacher-reset/self-reset/PIN-view 401, 외부 Origin 403, 운영 preflight 204입니다. 인증한 실제 학생정보/PIN을 조회·변경하지 않았습니다.
- 새 ZIP `wooriban-pin-management-2026-12-11.zip`: 325083바이트·18파일, SHA-256 `68905c81c43db002cbab8530f8cbae89b3416149d38960c497f8f15a33c9cd3b`, main JS `index-DdiFKZae.js`. 파일 해시와 새 서버 기능을 확인한 후 고정 프로젝트 Hosting만 배포합니다. 기존 12-10 ZIP의 학생 삭제·이름 일괄 저장 등 수정도 포함합니다.
- 기존 허용된 Drive 전달 방식으로 [최신 ZIP](https://drive.google.com/file/d/1tiEA18RyM1wefU3hCtay5iYuC-Salm5A/view?usp=drivesdk)을 저장했습니다. owner=sh191412@gmail.com 한 명·shared=false, 크기·원격 SHA-256 일치 확인. 학생정보/PIN/서버 비밀키/Functions 소스는 ZIP에 없습니다.
- 사용자가 PC 배포 완료를 확인했고 실제 운영 Hosting의 새 main `index-DdiFKZae.js`를 확인했습니다. HTML·JS·CSS·아이콘·manifest·서비스 워커·푸시 워커 **11개 파일의 SHA-256이 최신 ZIP과 전부 일치**합니다. index no-store·sw no-cache·새 main precache도 확인했습니다. Hosting release ID는 별도 조회하지 않았습니다.
- 배포 후 운영 공개 API **8/8**을 다시 통과했습니다. 확인 범위는 새 파일 반영·서버 기능·익명 접근 차단이며, 실제 교사/학생으로 PIN을 조회·변경하는 검증은 실행하지 않았습니다. Chrome에서 새로고침/업데이트 적용 뒤 학생 ‘설정 → 내 PIN 변경’, 교사 ‘설정 → 학생 관리 → 현재 PIN 보기’를 사용할 수 있습니다. 기존 PIN은 새 화면에서 다음 성공 로그인 또는 명시적 변경 후부터 조회 가능합니다. 이전 기기 알림 권한 응답 지연은 별도 미해결 상태입니다.

## 2026-12-10 학생 관리 보완

**학생 관리 서버 배포 완료 / 새 Hosting 사용자 실행 대기**

- 소스 `993c23437560246317c812c6ab0b87889a4bb814`, Worker `0bb25083-04ca-48d0-af3d-71f404e6258f`, 시작 1ms입니다. 기존 비밀값·푸시 활성화·cron을 `--keep-vars`로 유지했습니다.
- 실제 health에서 configured=true, history/push/examPhotos=true, examCatalog=1, studentManagement=1을 확인했습니다. 익명 PIN 변경·학생 삭제·이름 일괄 저장은 모두 401이며 학생 자료를 조회하거나 변경하지 않고 점검했습니다.
- 새 ZIP `wooriban-student-management-2026-12-10.zip`: 322381바이트, 18개 파일, SHA-256 `8a3f34a6560c16eefa9e8ae19c5a1f84bb4151d29b0a529aec9553f6471d67f4`. 새 main JS는 `index-BRva6009.js`입니다. 파일·서버 기능을 먼저 확인한 뒤 Hosting만 non-interactive로 배포하며 학생 명단·PIN·서버 비밀키·Functions는 포함하지 않습니다.
- 이 환경에는 Firebase CLI 운영자 로그인이 없어 이전처럼 PC에서 배포 스크립트를 실행해야 화면에 버튼이 표시됩니다. 사용자의 Deploy complete와 원격 파일 반영을 확인하기 전에는 Hosting 완료로 표시하지 않습니다.


최종 검증: 단위·HTTP 테스트 **253/253**, TypeScript·운영 빌드·Worker strict·Functions 호환 빌드 통과. 실제 로컬 Firestore **9/9**, Auth Emulator claim refresh, 가상 Chromium UI **8/8**을 확인했습니다. 합성 문서 1,248개와 테스트 계정을 정리했습니다. 보호된 401은 현재 사용자와 토큰이 여전히 같은 경우에만 로컬 푸시 중지·로그아웃을 진행합니다.

사용자가 학생 삭제·비밀번호 변경과 이름 일괄 수정을 요청했습니다. 이름은 여러 행 입력/학번·이름 TSV·CSV 붙여넣기 후 한 번에 저장하며 전체 버전 검사를 거칩니다. 삭제·복원은 같은 UID·PIN·기록을 보존합니다. PIN은 선택 학생만 교사가 확인 후 바꾸며 기존 PIN 원문은 조회하지 않습니다. 실제 학생 삭제·복원·PIN 변경·명단 저장을 이 작업에서 실행하지 않았습니다.

로컬 Auth Emulator에서 custom claim의 refresh 후 유지, 실제 Firestore Emulator 9/9 그룹과 합성 문서 1,248개 정리를 확인했습니다. 실제 Chromium의 가상 데이터 UI 8/8, 649/390px overflow없음·JS error0도 확인했습니다. 새 운영 서버·Hosting 배포 결과는 후속 항목에 기록합니다. 이전 알림 권한 응답 지연은 실행 기기·브라우저 확인 답변 대기 상태이며 이번 학생 관리 변경으로 해결됐다고 표시하지 않습니다.

## 2026-12-09 운영 Hosting 배포 확인 완료

- 사용자가 PC 배포 스크립트의 ‘Deploy complete’를 확인했습니다. 운영 주소 https://wooriban-2027.web.app 의 HTML에서 새 `index-D4jzakN8.js`를 확인했습니다.
- 원격 HTML·JS·CSS·아이콘·manifest·서비스 워커·푸시 워커 **11개 파일의 SHA-256이 배포 ZIP과 모두 일치**합니다. index no-store, sw no-cache와 새 자산 전체 precache도 확인했습니다. 새 Hosting release ID와 원격 Firestore 인덱스 메타데이터는 별도로 조회하지 않았습니다.
- 운영 API 공개 검사 **7/7** 통과: health의 configured/history/push/examPhotos=true·examCatalog=1, no-store, 운영 Origin 허용·외부 403, 익명 state/photo 401, OPTIONS 204·GET portal 405입니다.
- 서버는 `204f75e9-b4f0-4272-963c-779ac1bfe4ed`, 화면 소스는 `b0a479809cd037a13c66daa6410ef17374f5a813`에 대응합니다. 기존 18명 계정/PIN 재발급·비밀번호 조회·결제 연결·Functions 배포는 하지 않았습니다.
- 교사는 실제 사이트 새로고침·업데이트 적용 후 먼저 로그인합니다. 최초 교사 로그인 때 8종 시험 목록을 한 번 적용하며 기존 ID·이름·신청 기록은 보존합니다. 기존 학생 이름·학번은 ‘설정 → 학생 이름·학번 관리’에서 수정합니다. 새 학생 추가 명단인지 기존 18명 정보 수정인지는 아직 사용자 답변 전이므로 신규 발급을 실행하지 않습니다.
- 배포 확인 범위는 위 공개 파일·서버 검사와 사용자 CLI 완료 보고입니다. 새 운영 버전에서 인증 후 실제 학생 사진 신청·개별 엑셀 다운로드·화면 렌더링을 직접 확인한 결과는 아닙니다. 이전 Chrome 알림 실수신·자동로그인/새로고침/로그아웃 사용자 확인은 기존 완료 기록으로 보존합니다.

## 2026-12-08 운영 배포 진행

**2026-12-08 당시 서버 완료·Hosting 대기 기록 — 12-09 반영 확인 완료**

- 소스 `b0a479809cd037a13c66daa6410ef17374f5a813`, Worker `204f75e9-b4f0-4272-963c-779ac1bfe4ed`, 시작 2ms입니다. `--keep-vars`로 기존 비밀값·푸시 활성화·cron을 유지했습니다.
- 실제 health에서 configured/history/push/examPhotos=true, examCatalog=1을 확인했습니다. 익명 state/photo는 401, 허용하지 않은 Origin은 403입니다. 학생 데이터·계정·비밀번호를 조회하지 않고 확인한 결과입니다.
- 최종 테스트 209/209, 운영 빌드·Worker strict·Functions 호환 빌드 통과. 로컬 실제 Firestore 8/8 그룹 및 1,232개 합성 문서 정리도 확인했습니다. native Base64 지원 workerd에서 최대 사진 검증 elapsed 평균 1.21ms이며 실제 운영 요청 전체 CPU의 보장은 아닙니다.
- PC 실행용 `wooriban-production-2026-12-08.zip`: 316211바이트, 18개 파일, SHA-256 `62ba015ba69c8e7dda80bbfa0a9d3476f51e7b58c7c4d53085af1b7675a863ee`. 현재 빌드 main JS는 `index-D4jzakN8.js`입니다. 배포 스크립트는 새 서버 기능과 파일 해시를 확인하고 Hosting·사진 본문 인덱스 제외만 non-interactive로 배포합니다. 계정·PIN·서버 키·Functions는 묶음에 없습니다.
- 사용자에게 ZIP과 PC 배포 실행 안내를 전달했습니다. ‘Deploy complete’ 답변과 실제 HTML/asset 반영을 확인하기 전에는 Hosting 완료로 보고하지 않습니다. 이후 운영 주소에서 업데이트 적용·교사 로그인(8종 목록 일회 반영)·학생 신청 교시/사진·Excel ZIP을 확인합니다.


- 사용자가 운영 배포를 승인했습니다. 사진 포함 v2 백업·복구를 완료했고 사진 없는 v1과 호환합니다. 원격 운영 백업·복구를 실행한 것은 아닙니다.
- 새 화면에서 활성 교사 로그인 시 요청한 8종 시험 목록을 한 번 반영합니다. 기존 ID·이름·신청 기록을 보존하고 계정/PIN을 건드리지 않습니다.
- 300KiB 사진의 문자열 변환을 최적화했습니다. 로컬 Node 검증 중앙값 31.1→2.11ms, parse/검증/hash/encode 중앙값 5.77ms이며 실제 Worker 요청 전체 CPU와는 다릅니다.
- 네이티브 Firestore Emulator 8/8 그룹 통과, 합성 문서 1,232개 삭제·재조회 확인, productionAccess:false입니다.
- Cloudflare 공식 device 연결을 다시 완료했습니다. 기존 계정·비밀값을 유지하는 `wrangler deploy --keep-vars` 경로를 사용합니다. Firebase CLI 15.38.1에는 승인된 계정이 없어 Hosting은 운영자의 PC에서 공식 CLI 배포를 실행할 묶음을 준비합니다.
- 기존 18명/PIN 재발급·원본 학생 비밀번호 조회·결제 연결·Functions 배포는 금지합니다. 최종 배포 버전·Hosting 반영 결과는 후속 확인으로 기록합니다.

## 2026-12-07 시험 신청 추가 수정

검증: 194/194 테스트, 운영·검토 빌드, Worker strict, Functions 호환 빌드 통과. Worker HTTP 사진 업로드·읽기·교체·권한 검사는 합성 JWT/Firestore fixture로 수행했고 운영 학생 데이터에는 접근하지 않았습니다. 새 실제 브라우저 Canvas/미리보기 검사는 도구 연결 오류로 완료하지 못했습니다.

- Excel 열은 순번/학번/이름/시험종목/시험일/인정교시/사진파일로 고정했습니다. 사진이 있으면 XLSX와 사진을 ZIP으로 함께 내려받고 사진파일 열은 내부 상대경로로 연결합니다.
- 시작·끝 인정교시를 1~7에서 선택합니다. 기존 실제 시작시간·소유권·버전·중복 요청·시간 충돌 검사는 유지합니다.
- 선택형 수험표 캡처 첨부·미리보기·큐넷 안내를 추가했습니다. JPEG/PNG를 재인코딩하며 300KiB JPEG 한 장을 비공개 별도 문서에 저장하고 신청과 함께 원자적으로 commit합니다. 학생 본인·교사만 사진을 조회합니다. 본문은 state/history/audit/receipt에 넣지 않습니다.
- 사진 교체 시 이전 본문을 삭제하고 메타데이터 이력만 보존합니다. 기존 v1 백업은 사진을 포함하지 못하므로 해당 학급 백업·복구를 거부하는 guard를 추가했습니다. 당시 차단 사유였으며 2026-12-08 v2 형식 구현으로 해소했습니다.
- 소스·비공개 가상 검토 화면 작업입니다. 운영 계정/PIN/원본 학생 비밀번호/명단·수험표에는 접근하지 않았고, 운영 Worker·Hosting·인덱스를 배포하지 않았습니다. 상세는 [docs/EXAM-APPLICATIONS.md](docs/EXAM-APPLICATIONS.md).

## 2026-11-18 최신 화면 주석 작업

주석 6개를 PR 소스와 기존 소유자 전용 검토 사이트에 반영했습니다. 새로고침 오른쪽 위 배치, 청소구역 이름·추가, 교사 시험 학번 드롭다운, 시작시간 전용 신청, 신청 관리 설명, 8종 기능사 기본 목록입니다. 상세 검토 방법과 제한은 [REVIEW.md](REVIEW.md)를 참고합니다.

- 테스트 171/171, TypeScript·운영/검토 빌드·Worker strict·Functions 빌드 통과. 이번 native Firestore emulator 전역 검사는 재실행하지 않았고 새 end 제거·owner mirror·audit는 합성 저장소 회귀검사로 확인했습니다.
- 브라우저 연결 도구가 sandbox 오류를 반환해 이번 화면의 자동 시각 검사는 하지 못했습니다. 비공개 사이트 게시 성공과 소스 검증은 별도로 기록합니다.
- 운영 Firebase/Worker에는 이 검토 변경을 아직 배포하지 않았습니다. 최종 반영 시 서버부터 배포한 뒤 Hosting을 반영하고, 교사 설정에서 기존 시험 종목은 접수 중지하고 요청한 8종을 추가합니다. 기존 typeId·과거 신청 이름을 덮어쓰거나 초기 명단 프로비저닝을 재실행하지 않습니다.
- 기존 18명 계정·PIN 유지, 기존 학생 비밀번호/Sheet 비밀번호 열 조회 금지, 결제 연결 금지, Chrome 실수신 완료 상태는 그대로입니다.

# Firebase 실제 배포 이어가기

## 현재 상태 — 2026-11-17 KST

- 작업: PR #1, `setup/firebase-workers-free`. 최종 모바일 수정본의 Hosting 배포를 확인했고, 2026-11-17 갤럭시 S25의 Chrome에서 교사 본인 기기 테스트 알림의 실제 표시를 사용자가 확인했습니다. Android/갤럭시는 사용자 선택에 따라 Chrome 기준으로 운영합니다.
- 서비스: https://wooriban-2027.web.app
- API: https://wooriban-2027-api.wooriban-2027.workers.dev
- 프로젝트 `wooriban-2027`, 학급 `2027-1-11`, 2027학년도, 학생 18명·교사 1명 구성은 유지합니다.
- **Worker 발송 활성화 배포 완료:** `313127d5-a042-438e-9070-d2b84288b10a`, 시작 시간 2ms, cron 1분입니다. 사용자 권한 설정 성공 확인 후 `PUSH_ENABLED=true`로 배포했고 실제 health에서 `apiVersion=2`, `configured=true`, `history=true`, `push=true`를 확인했습니다. 준비 버전 `fec4aac2-c0d4-4296-888d-bf988e4f27cd`와 교사 로그인 수정 버전 `84269e08-87cf-4a1e-8066-d6bbdeb9ff96`는 이전 배포입니다.
- **최종 Hosting 수정본 배포 확인:** 2026-11-16 사용자가 `Deploy complete`를 확인했고 실제 HTML에서 `index-Du6E2s1x.js` 참조를 직접 확인했습니다. 최종 SW SHA-256 `c629e245c86a775ecdfe8f1ac20be5d70e9210f8817eb13629e52dc03dac20e6`, push-worker SHA-256 `b9316898462c6bd57ed6f7a9dc49c1d1b3e666a831ec828a692f36d014ae59d2`가 준비한 패키지와 일치하며 공개 브라우저 검사 16/16을 통과했습니다. 페이지 오류와 금지 작업 시도는 모두 0개입니다. 직전 푸시 화면 `index-1yDFAHFr.js`는 당시 SW·push-worker 해시 일치와 공개 검사 16개를 통과한 이전 배포입니다. 더 앞선 기본 기능 번들은 `index-BKi-e-_2.js`였습니다. 새 Hosting release ID는 조회하지 않았으며 기존 `293841b2aa5c57a6`은 과거 배포입니다.
- 사용자 공식 Cloudflare device 로그인 완료와 대상 계정을 확인한 뒤 `wrangler deploy --keep-vars`로 기존 비밀 설정을 유지해 배포했습니다. Firebase·Cloudflare 결제 연결, Blaze·Workers 유료 업그레이드, Functions·Secret Manager 배포는 하지 않았습니다.

## 2026-11-17 추가 수정 — 비공개 화면 검토 단계

- 사용자 요청에 따라 좌석표를 3행 6열, 가로 1·2/3·4/5·6열 짝꿍으로 준비했습니다. 기존 UID·배정 순서·좌석 편집 권한을 유지하며 실제 배정 데이터를 재생성하지 않습니다.
- 교사 전용 이름·학번 편집기를 준비했습니다. 학생 고유 UID와 기존 PIN을 유지하며, 학번 변경 시 로그인 매핑·이전 학번 폐쇄·프로필·감사를 원자적으로 저장합니다. PIN 원문 조회·변경·재설정 기능은 추가하지 않았습니다. [학생정보 보안](docs/STUDENT-PRIVACY.md) 참조.
- 비공개 스프레드시트 문제은행을 CSV로 내려받아 로컬 검토 후 한 문제를 비활성 새 초안으로 불러옵니다. 기존 교사 저장 버튼으로만 저장·출제하며 원본 시트를 공개하거나 자동 대량 출제하지 않습니다. [문제은행 절차](docs/QUIZ-BANK.md) 참조.
- 전체 단위 검사 **150/150**, TypeScript·운영 빌드·Worker strict·dry-run 통과. 실제 로컬 Firestore Emulator **7/7** 통합 그룹에서 프로필 매핑 변경·동일 UID 복귀를 확인하고 합성 문서 **1,219개**를 삭제·재조회 검증했습니다. 실제 학생 계정·PIN·원본 시트·credential 문서를 읽거나 변경하지 않았습니다.
- 신규 기능은 PR 소스와 실제 정보가 없는 소유자 전용 검토 Site에 준비합니다. 이 기능들의 실서비스 Worker·Firebase Hosting 배포는 아직 하지 않았으며, 위 Chrome 푸시 배포·실수신 완료 사실과 구분합니다. 화면 주석을 반영한 뒤 최종 배포를 진행합니다.
- 현재 익명 학번 선택 목록의 직접입력 전환 여부를 사용자에게 선택 요청했습니다. 기존 로그인 흐름은 선택 답변 전까지 유지하며 현재 학번 목록 공개 사실을 보안 문서에 명시합니다.
- 검토 Site 프로젝트 `appgprj_6afc08ccf6688191917dcfaf2481c123`, 로컬 소스 `/workspace/sites/wooriban-layout-review-20261117`. 소유자 1명·그룹 없음의 private audience를 확인했습니다. 실제 Firebase 설정과 서버 소스·학생정보를 복사하지 않고 가상 교사·학생18명을 사용합니다.
- 검토 화면: https://wooriban-layout-review-20261117.flowinglapwing8.chatgpt.site . 요소 선택형 수정 메모를 포함한 비공개 게시가 성공했습니다. Site source commit `d96b5801a315c54d0695e362fb8283fd20f55473`, saved version `appgprj_6afc08ccf6688191917dcfaf2481c123~appgver_95dc2d3124bc8191b0bf7c477bf6de9f`, deployment `appgdep_6afc13a1a8488191ba7be372fc43f03e`입니다. 이후 수정도 같은 Site ID를 재사용합니다.
- ‘수정 메모 → 요소 선택 → 메모 저장 → 모든 메모 복사’로 이 대화에 전달합니다. 메모는 브라우저 로컬에만 보관하고 입력값·PIN은 자동 수집하지 않습니다. 자동 채팅 전송은 없습니다. [검토 안내](REVIEW.md) 참조.
- 관리형 미리보기 relay와 Cloud browser 연결은 환경 오류로 사용할 수 없어 자동 시각 QA를 완료하지 못했습니다. 타입·단위·SSR·네이티브 배포 확인과 사용자 화면 검토를 구분합니다.

## 기존 계정·PIN 보호

**학생 발급·학급 초기화를 다시 실행하지 않습니다.** 기존 18명 계정·PIN·포인트를 재발급하거나 덮어쓰지 않았습니다. 원본 시트의 기존 비밀번호 열도 조회하지 않았습니다. PIN·명단·서버 키·pepper·운영자 OAuth 정보는 Git과 정적 배포에서 제외합니다.

비공개 PIN 전달 파일은 `imports/student-login-codes.private.json`입니다. 운영자가 별도 보관하며 소스 ZIP에는 없습니다. 현재 작업 환경에도 해당 파일이 없습니다. 학생은 배포 사이트에서 학번과 이미 발급된 네 자리 PIN으로 로그인합니다. 비밀번호·PIN·인증 코드를 채팅에 요청하지 않습니다.

런타임 서버 계정의 기존 `roles/datastore.user`, `roles/firebaseauth.viewer`를 유지하며 학생 Auth 계정 생성·변경·삭제에 사용하지 않습니다. 사용자는 공식 gcloud를 사용하는 설정 도구의 성공 문구를 확인했습니다. 이 도구는 FCM API 두 개와 기존 계정의 `roles/firebasecloudmessaging.admin`만 추가하며 Auth 관리 권한·결제·기존 역할은 변경하지 않습니다.

## 이번에 구현한 후속 작업

- 명령별 허용 필드·타입·길이·실제 날짜 검사, 학생 전용 권한, 미처리 신청 수 제한과 사용자별 쓰기 제한.
- 교사용 설정 입력 폼, 제출된 문제의 내용·정답 동결, 학생의 대기 시험 신청 수정·처리 버전 검사.
- 원장·신청·문제풀이·공지·문제 정의·알림·감사 이력을 개별 문서로 분리하고 소유자별 조회·서버 커서·중복 요청 영수증·포인트 요약·전체 미읽음 개수 유지.
- 기존 이력은 원자적으로 보존·이전합니다. 첫 이전과 동일한 commit에 원본 상태를 `migrationBackups`에 복사합니다. 복구 세대 포인터를 지원합니다. [저장 구조](docs/STORAGE.md) 참조.
- 이력 전체·영수증을 같은 시점으로 백업하고 새 세대를 준비한 뒤 CAS로 전환하는 복구, 비공개 파일·체크섬·로컬 보관 정리·일일 실행 도구. 실제 운영 실행·예약 등록은 아직 하지 않았습니다. [운영 절차](OPERATIONS.md) 참조.
- PWA 정적 앱 사전 캐시·설치 안내·오프라인 복귀·사용자 선택 업데이트·실패한 업데이트 보존.
- FCM 기기 등록·사용자 동의·계정 전환/로그아웃 정리·한도 있는 원자적 큐·재시도·교사 본인 기기 테스트 발송을 구현·배포했습니다. 앱·기기의 수신 의사는 **기본 켜짐**이고 명시적인 거부는 보존합니다. 브라우저/OS 권한은 사용자가 직접 허용해야 합니다. 서버 발송은 `PUSH_ENABLED=true`로 활성화했고 갤럭시 S25 Chrome의 교사 본인 기기 테스트 실수신을 확인했습니다. [푸시 절차](docs/PUSH.md) 참조.
- 구형 화면이 배포 전환 중 동작하도록 Worker 조회 호환 경로를 유지했습니다. 새 화면은 `clientVersion=2`로 필요한 현재 상태만 읽고 이력은 별도 조회합니다.

## 검증 결과

- 새 푸시 준비 소스: `npm test` **119/119**, Python 설정 도구 검사 **22/22**, 새 푸시 UI 검사 **10/10**, Worker strict 검사·실제 Firebase 설정 프런트 빌드·Wrangler dry-run 통과. 이 결과는 준비 코드의 로컬 검증이며 FCM API·IAM 적용이나 실제 발송·기기 수신 완료를 의미하지 않습니다.
- 최종 모바일 수정 Hosting(`index-Du6E2s1x.js`)의 공개 브라우저 검사 **16/16** 통과: 새 JS·SW·push-worker 일치, 학생 선택 18개, 데모 미노출, 자동로그인 선택, PWA 활성화·사전 캐시·오프라인 복귀·개인 API 캐시 제외·모바일 폭·오류 없음. 로그인·계정 변경·기기 등록·발송 요청은 시도하지 않았으며 인증된 푸시 설정과 실수신 검사는 아닙니다.
- 이력·로그인 수정 배포 당시 `npm test` **93/93**, Worker strict 검사, 프런트 TypeScript·실제 Firebase 설정 빌드, Functions 호환 빌드, Wrangler dry-run 통과.
- 격리된 가상 데이터 브라우저에서 학생/교사 화면·권한 표시, 앱 새로고침·로그인 유지·로그아웃, 시험 신청 생성·수정, 실장 배치 편집, 교사 필드 저장, 미래 문제 비공개, 개인 포인트 조회 등 **17개** 확인. 실제 서비스에 테스트 계정·포인트·신청을 넣지 않았습니다.
- 격리된 Chromium PWA **10개** 시나리오 통과. 설치 가능성 오류·페이지 오류 없음. 실제 Android/iOS 설치·수신 검증은 아닙니다.
- 새 Worker 실제 API: 학번 18개 반환, 비로그인 401, 타학급 403, 비허용 Origin 403, 잘못된 요청 400 통과. 기존 18명 PIN을 읽거나 다시 로그인시키지 않았습니다.
- 60일·18명 일일 퀴즈와 1년 포인트 기록을 보관해도 주 상태 크기가 제한 안에 있고, 경합 시 한 번만 지급·예약 만료 처리·복구 세대 전환·전체 백업·중복 키 보존을 모의 Firestore로 확인했습니다. 실제 로컬 Firestore Emulator에서도 교사/학생 조회, 6회 동시 요청의 단일 반영, 과소 잔액 경합, 커서·소유권, 501건 범위 조회 등 6개 통합 그룹을 통과하고 가상 문서 1,209개를 정리했습니다. 수정 서버 배포 후 사용자 확인으로 교사 인증 조회와 설정 화면 정상 동작을 확인했습니다. 운영 데이터 이전·portal CPU/장기 무료 쿼터는 별도 검증 대상입니다.
- 사용자가 기존 Hosting에서 자동로그인, 브라우저 새로고침 후 로그인 유지, 로그아웃 후 새로고침 시 비로그인 유지까지 직접 확인했습니다. 계정 역할·로그인 방식은 이 보고에서 특정하지 않았습니다.
- 2026-11-16 제한된 Worker 관찰에서 현재 버전의 `/portal` POST 2건은 HTTP 200·예외 0, CPU 10ms·14ms였습니다. 요청 본문·사용자·행동은 기록하지 않았으므로 특정 기능의 수치로 단정하지 않습니다. 이 작은 표본은 전체 명령·최악 경로·장기 무료 쿼터 검증을 대체하지 않습니다.
- 이전 Worker `04f64559-5bfd-4c06-91cd-fd0c030377e7`의 18명 실제 로그인·토큰 교환·학급 조회 및 로그인 CPU 5~8ms, portal 1~5ms 결과는 과거 배포의 결과입니다. 이를 새 버전의 실측으로 간주하지 않습니다.

## 기기 푸시 상태 — Chrome 교사 본인 기기 실수신 확인

- 사용자 제공 공개 VAPID 키를 P-256 공개 키로 검증하고 서버 공개 설정에 반영했습니다. 비밀키를 발급하거나 교체하지 않았습니다.
- `c8b2e3f`에는 기본 수신, 기존 수신 거부 보존, 이미 허용된 기기 자동 연결, 권한 미결정 기기의 ‘알림 허용’ 안내, 교사 본인 기기 테스트가 구현돼 있습니다. 새 화면과 활성화 Worker가 실제 서비스에 배포됐습니다.
- 초기 푸시 Hosting 패키지 `wooriban-push-ready-2026-11-15.zip`을 준비했습니다. **297159바이트**, SHA-256 `97ad73956a69b555ab1db8209a23ad74468d9f5ea92cc6f24b4d92b34f79272b`, 16개 파일이며 `configure-push.py`와 빌드된 화면·Hosting 전용 설정·실행 파일을 포함합니다. 당시 화면 번들은 `index-1yDFAHFr.js`였습니다. 명단·PIN·서버 비밀값은 포함하지 않습니다.
- 초기 패키지의 서비스 워커 SHA-256은 `e5e7f03165e02f5f26f8f25da3db3022c4b392842f4f8c331f4b324ab5e201f8`, `push-worker.js`는 `b9316898462c6bd57ed6f7a9dc49c1d1b3e666a831ec828a692f36d014ae59d2`입니다. 당시 패키지·준비 폴더·빌드 결과·실제 Hosting의 일치를 검사했습니다.
- 사용자가 설정 파일과 **새 ZIP**의 저장을 명시적으로 허용한 뒤 비공개 Drive 파일로 전달했습니다. 메타데이터에서 297159바이트·공유 꺼짐·소유자 1명만 존재함을 확인했습니다. 전달과 새 Hosting 배포 확인은 완료했습니다.
- 사용자가 `configure-push.py --apply --confirm wooriban-2027`의 `FCM APIs and the single IAM binding were configured` 성공 문구를 확인했습니다. 이 도구는 기존 계정 검증 후 FCM API 두 개와 발송 역할 하나만 추가합니다. 운영자 Google 인증정보를 작업 환경으로 가져오지 않았습니다.
- 배포된 `/pushDevice`에 인증 없이 보낸 `test` 요청은 401·`Cache-Control: no-store`로 거부됐고 발송되지 않았습니다. 이는 인증 거부 검사이며 실제 기기 수신 검증을 대신하지 않습니다.
- 현재 상태는 **서버 발송 활성화·최종 Hosting 확인·갤럭시 S25 Chrome의 교사 본인 기기 테스트 실수신 확인 완료**입니다. health의 `push=true`와 별개로 사용자가 실제 시스템 알림 표시를 확인했습니다. 앱 내 알림은 기존대로 동작합니다.

## 갤럭시 기본 브라우저 연결 대기 수정과 Chrome 운영 선택

- 사용자는 갤럭시 S25 기본 브라우저에서 이미 알림을 허용했지만 전역 권한 안내가 반복되고, 허용 버튼이 비활성화된 채 완료되지 않으며 테스트 버튼이 없다고 보고했습니다. 실제 기기의 브라우저 내부 원인은 아직 확인되지 않았습니다.
- 권한 응답·푸시 토큰 연결의 무제한 대기와 자동 연결 실패가 화면에서 드러나지 않는 경로를 수정했습니다. 권한 요청은 콜백·Promise를 모두 처리하고, 권한 변경·앱 복귀 시 상태를 갱신합니다. 두 허용 버튼은 한 요청을 공유합니다.
- 지원 확인 3초·권한 응답 30초·기기 연결 20초 제한 후 오류·재시도를 표시합니다. 늦게 완료된 요청은 등록 상태를 되살리지 못합니다. 기존 계정 전환·로그아웃 직렬 정리와 수신 거부 보존은 유지합니다.
- 교사의 ‘테스트 알림 받기’는 연결 전에도 표시하며, 사용할 수 없는 이유를 설명합니다. 실제 등록 전 발송은 계속 금지합니다. 브라우저 권한과 연결 진행 상태를 별도로 표시합니다.
- 서비스 워커 조회도 1초로 제한하고 조회 후·메시지 전송 직전에 현재 세대를 확인합니다. 오래된 허용 쓰기는 차단하지만 수신 차단 쓰기는 FIFO에서 취소하지 않습니다. 로그아웃의 3초 예산에는 로컬 차단·서버 해제·직렬 토큰 삭제 전체를 포함하며, 늦은 정리 작업 추적은 유지합니다.
- 수정 소스 검사 **130/130**, 모바일 격리 UI **19/19**, TypeScript·운영 빌드 통과. UI 검사는 Samsung 형식 UA의 Chromium과 가상 권한·토큰 응답을 사용했으며 실제 삼성 인터넷·실수신 검증은 아닙니다.
- 수정 Hosting ZIP: `wooriban-push-fix-2026-11-16.zip`, 295087바이트, 15개 파일, SHA-256 `94091623450e8987706c9dbd8f0ef88dbc011c208a6b646c8aedac627bcd353e`. 명단·PIN·서버 키·권한 설정 도구 소스는 없습니다. 새 JS `index-Du6E2s1x.js`, SW SHA-256 `c629e245c86a775ecdfe8f1ac20be5d70e9210f8817eb13629e52dc03dac20e6`입니다. push-worker는 기존 해시와 같습니다.
- 2026-11-16 사용자가 최종 수정 ZIP의 저장을 명시적으로 허용한 뒤 소유자 전용 비공개 Drive 파일로 전달했습니다. 메타데이터에서 295087바이트·공유 꺼짐·소유자 1명만 존재함을 확인했습니다. 파일 전달 후 사용자가 본인 PC의 Hosting 배포에서 `Deploy complete`를 확인했고 실제 HTML에서 최종 `index-Du6E2s1x.js` 참조를 확인했습니다. 앞서 휴대폰 새로고침 후에도 계속됐던 증상은 직전 `index-1yDFAHFr.js`에서의 보고이며, 이후 사용자가 Chrome을 선택했고 같은 갤럭시의 교사 본인 기기 테스트 실수신을 확인했습니다. 삼성 인터넷에서 해결됐다는 의미는 아닙니다. Worker·FCM 설정은 활성화된 그대로입니다.

## 수정본 배포 후 첫 갤럭시 확인

- 사용자는 홈 화면에 추가한 앱으로 열고 있으며, 최종 수정본에서 브라우저 권한이 ‘허용 대기’로 표시되고 ‘브라우저의 알림 권한 응답이 없습니다’ 제한 시간 오류가 나온다고 확인했습니다. 당시 기기 등록 전의 native `Notification.requestPermission` 응답 단계로 좁혀졌습니다.
- 당시 삼성 인터넷 앱을 직접 열어 주소창에서 같은 사이트로 접속한 뒤 권한·연결·본인 테스트를 확인하도록 안내했고, 일반 창도 미응답이면 사이트별 허용/차단 목록을 확인하도록 안내했습니다. 앱 알림과 사이트별 권한은 별도이며, 홈 화면 실행이 이번 문제의 원인이라고 확정한 것은 아닙니다.
- 삼성 인터넷은 Notification·Push API를 공식 지원합니다. [삼성 PWA 문서](https://samsunginternet.github.io/docs/progressive-web-apps), [삼성의 사이트별 알림 안내](https://www.samsung.com/hk_en/support/mobile-devices/deactivate-notifications-from-websites-on-my-samsung-phone/)를 참조합니다. 삼성 인터넷이 원래 미지원이라는 판정은 하지 않습니다. 사용자가 Chrome 운영을 선택했으므로 추가 삼성 디버깅은 진행하지 않습니다.

## Chrome 운영 선택과 최종 수신 확인

- 사용자는 ‘크롬으로 하니까 되네’, ‘그냥 크롬으로 하자’라고 확인해 Android/갤럭시 운영 브라우저로 Chrome을 선택했습니다.
- 2026-11-17 사용자가 ‘실제 테스트 알림도 떴습니다’라고 명시적으로 확인했습니다. 확인 범위는 갤럭시 S25의 Chrome에서 교사 본인 기기로 보낸 테스트 알림의 실제 시스템 표시입니다. 이 범위의 기기 알림 목표는 완료됐으며 같은 테스트를 다시 요청하지 않습니다.
- 학생 전원 기기, 일반 큐를 통한 학급 방송 실수신, iOS, 장기 무료 쿼터까지 확인한 결과는 아닙니다. 삼성 인터넷 문제의 해결을 주장하거나 추가 조사를 계속하지 않습니다.

## 일반 운영 안내

1. Android/갤럭시에서는 Chrome을 직접 열고 서비스 주소에 접속합니다. Chrome 메뉴의 ‘앱 설치’ 또는 ‘홈 화면에 추가’로 바로가기를 만듭니다. 기존 삼성 인터넷에서 만든 아이콘과 구분해 Chrome에서 추가한 아이콘을 사용합니다.
2. 앱의 알림 수신 기본값은 켜짐이며 브라우저·운영체제 권한은 각 기기에서 사용자가 허용합니다. 명시적으로 끈 수신 선택은 보존합니다. 기존 학생 계정·PIN을 재발급하지 않습니다.
3. 자동 백업은 기록 복구를 위한 선택형 운영 기능입니다. 상시 호스트 선택·자동 예약 설정은 보류하고 수동 백업 도구를 유지합니다. 자동 예약 여부를 로그인·포인트 기능 완성의 필수 조건으로 취급하지 않습니다.

PR은 아직 초안입니다. 운영 인증·실제 분리 쿼리·실기기·운영 백업 검증까지 끝난 상태로 표시하지 않습니다. 새 코드를 배포할 때 기존 계정/PIN 재발급·기존 비밀번호 조회·결제 연결로 우회하지 않습니다.
