# MoRanCode Desktop 한국어 용어집과 말투

웹 UI 언어팩(`src/client/dicts/`)과 셸 사전(`apps/desktop/src/locale.ts`의 `ko`)이 따르는 기준이다. 번역 지시문(`scripts/translate.ts`)은 이 파일의 "말투"와 "용어" 절을 그대로 싣는다. 기준 문서는 문구 정본 `copy.md`(morancode 저장소 `.review/orchestration/dsh-rebrand-preview/work/copy.md`)이고, 정본에 있는 문구는 번역 결과보다 앞선다.

## 말투

- 해요체로 쓴다. 안내·상태 문장은 "~해요", "~했어요", "~할 수 있어요". 사용자에게 하라고 할 때는 "~하세요". 합쇼체("~합니다", "~하십시오")와 반말을 쓰지 않는다. 근거: 정본 전체가 해요체다("작업 공간을 준비하고 있어요…", "브라우저에서 로그인을 완료하세요").
- 오류는 "무엇을 하지 못했어요. 어떻게 하세요." 꼴로 쓴다. 예: "업데이트를 확인하지 못했어요. 인터넷 연결을 확인한 뒤 다시 시도하세요." "실패했습니다", "오류가 발생했습니다"를 쓰지 않는다.
- 단추·메뉴 항목·탭 이름은 짧은 명사형으로 쓴다: "새 대화", "폴더 선택", "링크 복사", "다시 시도", "멈추기", "이름 바꾸기". 마침표를 붙이지 않는다.
- 진행 중인 상태는 "~ 중"("파일 읽는 중", "불러오는 중…"), 끝난 상태는 "~ 완료"("명령 실행 완료")로 쓴다.
- 확인 대화상자 제목은 물음 꼴: "MoRanCode를 종료할까요?", "로그아웃할까요?".
- 설정 칸 이름·라벨은 명사구, 칸 설명은 해요체 문장.
- 화면에 보이지 않는 보조 기술용 이름(`aria`, `label`, `title` 키)도 같은 말로 짧은 명사구로 쓴다.
- 주어 "당신", "귀하"를 쓰지 않는다. 영어의 "you/your"는 대개 빼고 옮긴다.
- 영어 대문자 꼴(SYSTEM, USER)은 한국어 낱말로 옮긴다(시스템, 사용자). 영어의 제목 대문자는 따르지 않는다.
- 숫자 뒤에는 단위를 붙인다: "{count}개", "{count}줄", "{n}초". 영어 단수·복수 키(`.one`, `.other`)는 둘 다 같은 꼴로 옮긴다.
- 문장부호는 영어 원문을 따른다(원문에 마침표가 없으면 넣지 않는다). 말줄임표는 원문이 쓴 문자(`…` 또는 `...`)를 그대로 쓴다.

## 바꾸지 않는 것

- 자리표시자 `{name}`은 이름까지 그대로 둔다. 자리만 한국어 어순에 맞게 옮길 수 있다.
- 줄바꿈(`\n`), Markdown 꼴(`###`, `>`, `-`, `` ` ``), 슬래시 명령(`/plan`), 키 이름(Enter, Shift, ⌘, Ctrl), 파일·경로·환경 변수·설정 키 이름, 주소(URL), 코드 조각은 그대로 둔다.
- 고유명사와 기술 표기: MoRan, MoRanCode, Cordis, API, JSON, Markdown, PDF, MCP, PTC, SSH, URL, HTTP, Git, npm, Node.js, Python, macOS, Windows, Linux, localStorage.

## 제품 이름

- 제품을 가리키는 "DeepSeek Harness", "DSH", "Harness"는 "MoRanCode"로 옮긴다. 예: "Upgrade Harness" → "MoRanCode를 업데이트하세요".
- 화면 문구에 `dsh`, "DSH", "Harness"를 쓰지 않는다. 터미널 명령은 `morancode`로 쓴다(`dsh plugin add` → `morancode plugin add`). 스킬 이름(`dsh-doc`)과 환경 변수(`$DSH_HOME`)는 이름 대신 하는 일로 옮긴다(제품 문서 스킬). 위 "그대로 둔다"의 코드 조각·명령·경로라도 `dsh`가 들면 이 절이 앞선다. 남겨도 되는 것은 바꾸면 동작이 달라지는 식별자(저장 키 `dsh.*`, 패키지 이름 `@deepseek-ai/dsh-*`)뿐이고, 그것도 아래 예외 목록에 올린다.
- "DeepSeek"도 쓰지 않는다. 레이어가 끈 화면의 문구와 바꿀 수 없는 저장 키 식별자만 `scripts/checks.ts`의 `PRODUCT_NAME_EXEMPT`에 까닭과 함께 두고, 나머지가 나오면 `validate.ts`가 실패한다.
- "공동체", "커뮤니티"를 쓰지 않는다.

## 용어

정본에 있는 말은 "정본"이라고 적었다. 나머지는 Gemini 4 Neon Medium이 낸 후보(`work/p2-ko/neon/glossary.md`)에서 골랐고 까닭을 적었다.

| 영어 | 한국어 | 까닭 |
|---|---|---|
| session, conversation | 대화 | 정본("New Session" → "새 대화", "이 대화에서 쓸 모델") |
| workspace | 작업 폴더 | 정본("작업 폴더", "Workspaces") |
| task | 작업 | 정본("작업을 멈췄어요", "예약된 작업") |
| model | 모델 | 정본 |
| approve / approval | 승인 | 정본("파일 수정 승인", "승인") |
| deny, reject | 거절 | 정본("거절") |
| allow / allow once / always allow | 허용 / 이번만 허용 / 항상 허용 | 승인·거절과 겹치지 않는 짧은 단추 이름 |
| stop | 멈추기 | 정본 |
| settings | 설정 | 정본 |
| sign in / sign out | 로그인 / 로그아웃 | 정본 |
| retry, try again | 다시 시도 | 정본 |
| copy / paste / cut | 복사 / 붙여넣기 / 오려두기 | 정본(메뉴) |
| copied (상태) | 복사했어요 | 정본(welcome-waiting 상태 3). "복사됨", "복사 완료"와 섞지 않는다 |
| read file / edit file / run command | 파일 읽기 / 파일 수정 / 명령 실행 | 정본 |
| agent | 에이전트 | AI 도구에서 굳은 말이고 짧다 |
| subagent | 하위 에이전트 | 에이전트가 부르는 아래 단계라는 관계가 분명하다("보조"는 역할이 흐려진다) |
| tool / tool call | 도구 / 도구 호출 | "도구"가 가장 쉽다. 승인·실행 흐름 화면에서 호출 한 번을 가리켜야 해서 "호출"을 쓴다 |
| plugin | 플러그인 | 제작 모드 문구가 플러그인을 직접 만드는 개념이라 "확장 기능"으로 풀면 mod(사용자 확장)와 겹친다 |
| mod | 사용자 확장 | "모드"(mode)와 소리가 같아 피한다 |
| provider | 모델 제공자 | 회사가 아닌 자체 서버일 수도 있어 "제공사"보다 넓은 말 |
| API key | API 키 | 굳은 말 |
| base URL | Base URL | 입력값 이름이라 원어를 둔다 |
| endpoint | 엔드포인트 | 기술 설정 칸에만 나온다 |
| turn | 턴 | 실행 흐름 도구 막대처럼 짧은 라벨이 많다. 문장에서는 "응답"으로 풀어도 된다 |
| message | 메시지 | 굳은 말 |
| prompt | 프롬프트 | AI 연수·도구에서 굳은 말 |
| context | 컨텍스트 | "컨텍스트 창", "컨텍스트 압축"처럼 붙여 쓰는 기술 칸이 대부분이다 |
| compaction | 컨텍스트 압축 | 위와 맞춘다 |
| token | 토큰 | 사용량 단위로 굳은 말 |
| steer | 중간 지시 | 작업 도중 덧붙이는 지시라는 뜻, 명사형 단추에 맞다 |
| queue / queued | 대기 목록 / 대기 중 | "대기열"보다 일상어 |
| mode | 모드 | 짧고 널리 쓰인다 |
| preset | 프리셋 | 구성 묶음 이름 |
| Standard mode / Creator mode | 기본 모드 / 제작 모드 | 제작 모드는 플러그인을 만드는 모드라는 뜻을 살린다 |
| permission / permission mode | 권한 / 권한 모드 | 짧은 설정 칸 이름 |
| Read Only / Workspace Write / Full access | 읽기 전용 / 작업 폴더 쓰기 / 전체 권한 | "작업 폴더"와 맞추고 단계가 넓어지는 순서가 보인다 |
| sandbox | 샌드박스 | 설정 칸에서 짧아야 하고 운영체제 문서와 같은 말이다 |
| Auto review | 자동 검토 | 토글 이름으로 짧다 |
| skill | 스킬 | 재사용 지침 묶음의 고유 개념 |
| goal | 목표 | 일상어 |
| plan | 계획 | "계획 모드"로 붙여 쓰기 쉽다 |
| job | 백그라운드 작업 | task(작업)와 가른다. 좁은 라벨에서는 "작업"만 써도 된다 |
| schedule / scheduled | 예약 / 예약된 | 정본("예약된 작업")과 잇는다 |
| automation task | 예약 작업 (목록·패널 이름은 "예약된 작업") | 정해진 때에 도는 작업이다. "자동화 작업"과 섞어 쓰지 않는다(첫 번역에서 두 말이 섞였다) |
| trajectory | 실행 흐름 | "궤적"은 어색하다. 시간축으로 실행 과정을 보는 화면 |
| deliverable | 결과물 | "산출물"보다 부드럽다 |
| workflow / workflow run | 워크플로 / 워크플로 실행 | 굳은 말 |
| terminal / shell | 터미널 / 셸 | 운영체제 앱 이름과 같다 |
| sidebar / right sidebar / panel | 사이드바 / 오른쪽 패널 / 패널 | 화면 영역 이름 |
| preview | 미리보기 | 표준 표현 |
| pin / unpin | 고정 / 고정 해제 | 명사형 단추 |
| archive | 보관 | 삭제와 가른다 |
| fork | 분기 | 대화에서 새 갈래를 나눈다. 단추는 "여기서 분기" |
| rename | 이름 바꾸기 | 운영체제 메뉴와 같다 |
| feedback | 피드백 | 단추는 "의견 보내기"로 풀어도 된다 |
| shortcut / command palette | 단축키 / 명령 팔레트 | 표준 표현 |
| slash command | 슬래시 명령 | `/`를 쳐서 쓴다는 뜻이 보인다 |
| attachment | 첨부 파일 | 메일·메신저와 같다 |
| reference | 참조 | 짧은 라벨 |
| mention | 멘션 | 협업 도구에서 굳은 말 |
| diff | 변경 내용 | 교사가 바로 알아듣는다 |
| log / session log | 로그 / 대화 기록 | 진단 칸은 "로그", 대화를 남긴 것은 "대화 기록" |
| team mode | 팀 모드 | 짧다 |
| resume | 이어서 하기 | "재개"보다 부드럽다 |
| interrupted | 중단됨 | 상태 표시 |
| open in app | 다른 앱에서 열기 | 이 앱이 아닌 앱으로 연다는 뜻 |
| folder / directory | 폴더 | 교사에게 익숙한 말 하나로 |
| file | 파일 | |
| enable / disable | 켜기 / 끄기 | 토글은 "켜기·끄기", 상태는 "켜짐·꺼짐" |
| default | 기본 / 기본값 | 정본("기본" 배지) |
| unavailable | 사용할 수 없음 | 상태 표시 |
| loading | 불러오는 중… | 정본 |
| search | 검색 | |
| delete / remove | 삭제 / 제거 | 데이터를 없애면 삭제, 목록에서 빼면 제거 |
| cancel | 취소 | 정본 |
| close | 닫기 | |
| browse | 찾아보기 | 정본(설치기) |
