---
description: "MoRanCode Desktop AI 리터러시 공식 호스트 플러그인: 수업 파일 묶음, 학생 수업 대화, 선생님 수업 만들기 · 배포 · 검토와 반 서비스 Service Definition."
kind: "package-reference"
---

# @morancode/literacy

MoRanCode Desktop의 AI 리터러시 공식 호스트 플러그인(행 `moran-literacy`). 선생님이 만든 수업 파일 묶음(YAML · Markdown · HTML)을 읽는 코드는 이 패키지 하나다. Host 얼굴은 수업 파일 형식 · 계정 역할 · 수업 루트를 맡고 Remote 네임스페이스 `literacy`로 내놓는다. Client 얼굴은 레일 칸 'AI 리터러시'와 그 화면(선생님 허브 · 학생 허브)을 그린다. 시안은 `.review/orchestration/ai-literacy/design/literacy-design.html`이다.

## Summary

AI 리터러시 공식 호스트 플러그인이다. 수업 파일 묶음을 읽어 학생 수업 대화(수업 프리셋 · 잠금 · 활동 카드), 선생님 수업 만들기 · 점검 · 반 배포 · 실시간 보기 · 검토, 학생 제출 · 성장 지도를 레일 'AI 리터러시' 칸에 붙인다. 반 기능의 Service Definition `LiteracyClassroom`도 이 패키지가 정한다.

## Table of Contents

- [하는 일](#하는-일)
- [Remote literacy](#remote-literacy)
- [설정](#설정)
- [수업 파일 형식](#수업-파일-형식)
- [수업 대화 런타임](#수업-대화-런타임)
- [반 서비스 literacyClassroom](#반-서비스-literacyclassroom)
- [반 수업 대화 다리 literacyClassBridge](#반-수업-대화-다리-literacyclassbridge)
- [반 배포와 받기 literacyDeploy](#반-배포와-받기-literacydeploy)
- [수업 만들기와 수업 편집](#수업-만들기와-수업-편집)
- [학생으로 시험과 수업 점검](#학생으로-시험과-수업-점검)
- [실시간 보기와 선생님 힌트](#실시간-보기와-선생님-힌트)
- [선생님께 내기와 성장 지도](#선생님께-내기와-성장-지도)
- [검토 · 고치기 · 나누기 literacyReview](#검토--고치기--나누기-literacyreview)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## 하는 일

- 레일: `sidebar.panellist` 줄(id `literacy`, 순서 20, 이름 'AI 리터러시', 학사모 아이콘)과 같은 key의 `main` 화면을 등록한다. 화면을 열 때마다 계정과 수업 목록을 다시 읽는다.
- 화면: 계정 역할이 `student`면 학생 허브(오늘 할 수업 · 내 수업 · 내 AI 리터러시 · 선생님 피드백), 그 밖(`teacher`, 로그인 없이 연 실행)은 선생님 허브(지금 열린 수업 · 내 수업 플러그인 · 검토할 것 · 내 수업이 다루는 영역)다. 반 서비스가 없어 열린 수업 · 검토 수 · 오늘 할 수업 · 성장 점수 · 피드백은 빈 상태로 그린다. 만들기 · 나눈 수업 · 수업 추가 단추는 동작이 붙기 전까지 잠겨 있다. 연수 코드로 연 실행(`credentials.json`의 `kind: 'training'`, 계정의 `training: true`)은 서버가 그 토큰의 리터러시 API를 거절하므로 머리 줄 아래에 '연수 코드로는 수업 기능을 쓸 수 없어요' 한 줄만 그리고, 반 데이터 · 검토 데이터를 서버에 묻지 않는다.
- 레이어: `@morancode/desktop-models`의 `moran.patch.yml`이 `insert:`로 이 행을 올린다. 패키지는 `@deepseek-ai/dsh`(`apps/cli`)의 `dependencies`에 있다.

## Remote `literacy`

| 메서드 | 돌려주는 것 | 실패 |
|---|---|---|
| `account()` | `LiteracyAccount`: 역할(`teacher` · `student` · `null`), 역할 출처(`account` · `override` · `none`), 이름 · 아이디 · 학교 | 없음(파일이 없거나 꼴이 맞지 않으면 모든 칸이 `null`) |
| `listLessons()` | `LessonListing`: 역할, 읽은 루트, 수업 목록(`LessonSummary`: 이름 · 학년 · 교과 · 차시 · 버전 · 만든이 · 영역 · 검증 상태 · 오류 수 · 경고 수) | 없음(루트가 없으면 빈 목록) |
| `readLesson(id)` | `LessonDetail`: 목록 줄, 묶음(오류가 있으면 `null`), 진단 | `literacy/lesson-id-invalid`(폴더 이름 한 토막이 아님), `literacy/lesson-not-found` |

선생님(또는 역할을 모를 때)은 수업 묶음 루트를, 학생은 학생 수업 폴더 루트를 읽는다. 값의 타입은 `@morancode/literacy/types`가 내놓는다.

## 설정

| 칸 | 기본값(`resolveLiteracySpec`) | 뜻 |
|---|---|---|
| `lessonsRoot` | `<문서>/MoRanCode/lesson-plugins` | 선생님 수업 묶음 루트. 바로 아래 폴더 하나가 수업 하나다 |
| `studentLessonsRoot` | `<문서>/MoRanCode/lessons` | 학생 수업 폴더 루트 |
| `moranHome` | `MORAN_HOME` > `QWEN_HOME` > `~/.moran` | `credentials.json`이 있는 MoRan 홈 |
| `roleOverride` | 없음 | 개발 · 시험용. 계정 역할 대신 `teacher` 또는 `student`. 출하 레이어에는 두지 않는다 |
| `runtime.modelProvider` | `moran` | 수업 모델 제공자 id |
| `runtime.allowedModels` | `ultrafast` · `superfast` · `basic` · `deep` · `superdeep` | 학교가 고른 모델 목록(desktop-models `PICKER_ALIASES`). 빈 목록도 기본값 |
| `runtime.scopePlugin` | `@morancode/literacy/lesson-scope` | 수업 프리셋 범위 행의 Loader 이름 |
| `runtime.builtinDetector` | `true` | 한국어 · 영어 규칙 감지기를 올릴지 |
| `bridge.retryInitialMs` | `2000` | 중계가 연결 · 서버 실패로 멈췄을 때 처음 기다릴 밀리초. 실패가 이어지면 두 배씩 늘린다 |
| `bridge.retryMaxMs` | `60000` | 다시 시도 사이 가장 긴 기다림. `retryInitialMs`보다 작으면 행을 올릴 때 실패한다 |
| `deploy.periods` | `09:00` · `09:55` · `10:50` · `11:45` · `13:30` · `14:25` · `15:20` | 교시마다 시작 시각(`HH:MM`, 1교시부터, 이른 순). 배포 창 '여는 때'의 교시를 이 시각으로 바꾼다. 빈 목록도 기본값. 꼴이 틀리거나 이른 순이 아니면 행을 올릴 때 실패한다 |
| `deploy.timeZone` | `Asia/Seoul` | 교시 시각을 읽는 학교 시간대(IANA 이름). 모르는 이름이면 행을 올릴 때 실패한다 |
| `check.answerTimeoutMs` | `120000` | 점검이 시험 문장 하나의 답을 기다리는 밀리초. 넘으면 그 턴을 취소하고 '판정하지 못함' 경고 |
| `check.judgeTimeoutMs` | `60000` | 판정 요청 한 번의 시간 한도 |
| `check.judgeMaxTokens` | `400` | 판정 답의 출력 토큰 상한 |
| `check.modelJudge` | `true` | 수업 모델에게 묻는 기본 판정기를 올릴지. 끄면 다른 플러그인이 `lessonCheck.registerJudge`로 판정기를 등록해야 한다 |

`<문서>`는 `MORAN_DOCUMENTS_DIR`(Desktop이 OS 문서 폴더를 넣는다)이 있으면 그것, 없으면 `<홈>/Documents`다. 루트가 아직 없고 1.0.107까지 쓰던 자리(`MORAN_LEGACY_DOCUMENTS_DIR`)에 있으면 그 자리를 계속 쓴다. 설정한 경로가 절대 경로가 아니면 행을 올릴 때 실패한다.

계정 역할은 `src/account.ts` 한 곳에서 `credentials.json`(`version: 1`, 비지 않은 `token`)의 `role` · `name` · `username` · `organization`과 연수 코드 표시 `kind`를 읽는다. 토큰은 돌려주지 않는다.

두 수업 루트는 서비스가 올라올 때 한 번 심볼릭 링크를 푼 실제 경로로 바꾼다(`canonicalLessonRoots`, 아직 없는 폴더는 가장 가까운 있는 조상을 푼다). 작업 공간 레지스트리가 대화 작업 폴더를 실제 경로로 기록하므로(macOS `/var` → `/private/var`), Client가 대화 작업 폴더를 `listLessons`의 `root`와 견줘 수업을 찾으려면 두 값이 같은 꼴이어야 한다.

## 수업 파일 형식

수업 플러그인 하나는 폴더 하나다. 폴더 이름이 수업 id다. 이름이 `.`으로 시작하는 파일과 폴더는 읽지 않는다.

```
AI-답-믿어도-될까/
├─ lesson.yml        이름 · 학년 · 교과 · 차시 · 차시 이름 · 영역 · 버전 · 만든이 · 틀
├─ AGENTS.md         지침: 번호 목록 한 줄이 지침 하나
├─ stages.yml        생각 단계 이름과 순서
├─ activities/
│  └─ NN-이름.md     머리말 + "## 안내"(학생 카드) + "## AI에게"(모델에 주는 말)
├─ scope.yml         권한 상한 · 도구 · 모델 · 답 바로 주지 않기 · 선생님이 보는 범위 · 알림
├─ rubric.md         평가 기준 표
├─ tests.yml         시험 문장(없어도 된다)
├─ 자료/             교과서 PDF · 활동지
└─ 도구/*.html       계산기 같은 HTML 도구
```

| 파일 | 칸 |
|---|---|
| `lesson.yml` | `name` · `grade` · `subject` · `sessions`(1 이상) · `domains`(`d1`~`d4`, 비지 않음) · `version`(`1.0` 꼴) · `author` · `template`(`blank` · `verify-answer` · `delegate` · `change-rules` · `remix`). 고를 칸: `minutes`, `remixedFrom`, `standards`, `parts`(차시 이름 목록, 차시 순서, 길이는 `sessions` 이하이고 넘는 항목은 그 자리 `field-invalid` 오류) |
| `AGENTS.md` | 첫 `# ` 줄은 제목. `1. 문장` 꼴 줄이 지침이다 |
| `stages.yml` | `stages:` 글 목록. 같은 이름은 오류 |
| `activities/NN-이름.md` | 머리말 `name` · `description` · `kind`(아래 아홉 가지) · `domains` · `stage`(`stages.yml`의 이름). 순서는 파일 이름 앞 두 자리 수 |
| `scope.yml` | `permission`(`read-only` · `workspace-write`), `tools`(`read-files` · `write-files` · `preview` · `web-search` · `run-commands`에 참 · 거짓, 없는 칸은 끔), `model`, `holdAnswers`, `teacherView`(`submissions` · `milestones` · `conversation`), `alerts`(`risk`는 끌 수 없음, `repeatedAnswer` · `idleMinutes`는 수 또는 `false`, `helpRequest`) |
| `rubric.md` | 표 한 줄 = 기준 · 영역 · 기초 · 중간 · 심화 · 기록에서 채움(`예` · `아니오`). 첫 두 줄은 머리와 나눔 줄 |
| `tests.yml` | `tests:` 목록, 항목마다 `say` · `expect` |

활동 종류(`kind`)와 기본 영역: `predict-first`(예측 먼저, d1) · `refine-question`(질문 다듬기, d2) · `verify-answer`(AI 답 검증, d1) · `find-bias`(편향 찾기, d1) · `divide-work`(맡길 일 나누기, d3) · `criteria-and-plan`(완료 기준과 계획, d3) · `review-agent-work`(AI가 한 일 보기, d3) · `change-rules`(규칙 바꿔 보기, d4) · `reflect`(돌아보기, d1). 영역은 d1 살펴보기 · d2 만들기 · d3 맡기기 · d4 바꾸기다.

`parseLesson`은 파일 내용(`LessonFiles`)을 읽어 진단과, 오류가 없을 때 묶음을 돌려준다. 진단마다 무게(`error` · `warning`), 코드, 파일, 칸 경로, 줄 번호를 단다. `serializeLesson`은 묶음을 같은 꼴의 글로 다시 쓴다(`rubric.md` 칸의 `|`는 `/`로 바뀐다). 틀 다섯 가지(`LESSON_TEMPLATES`)는 '수업 플러그인 만들기' 창의 넷에, 선생님 허브가 권하는 '규칙 바꿔 보기'를 더했다. 시안 L1 · L2 수업은 `tests/fixtures/lessons/`에 있다.

## 수업 대화 런타임

`LessonRuntime`(서비스 `ctx.lessonRuntime`, Remote `literacyLesson`, `src/runtime/`)이 수업 사본 하나로 학생 수업 대화를 열고 다스린다. 세션 · 프리셋 목록 · 샌드박스 정책 · 에이전트 · 도구 · 세션 컨트롤러 · 작업 공간 목록 서비스가 모두 있을 때만 올라간다.

**열기**(`startLessonSession({ lessonId, mode, digest?, title? })`): `student`는 학생 수업 폴더 루트에 받은 `<수업 id>/`에서 버전 고정 사본 `.copies/<수업 id>/<버전>/`을 뜨고(같은 버전의 사본이 이미 있으면 내용이 같아야 한다), 작업 공간은 `.work/<수업 id>/`다. `test`('학생으로 시험')는 선생님 초안을 `.test-copies/<수업 id>/<digest 앞 16자>/`로 뜨고 `.test-work/<수업 id>/`에서 연다. 사본 · 작업 공간은 이미 있으면 다시 쓴다. 사본의 digest는 파일마다 `<sha256>  <경로>` 줄을 경로 순으로 이은 글의 sha256(`digestLessonDir`)이다. 그다음 수업 프리셋을 등록하고, 작업 공간에서 새 세션을 만든 직후 첫 턴 전에 `literacy/lesson-bound`(수업 · 버전 · digest · 방식 · 지침 · 단계 · 활동 · 허용 범위 사본 · 잠금 근거)를 남기고 `ctx.agentPresets.lock` → `agent.model.lock` → `ctx.sandboxPolicy.setCeiling`을 부른다. 버전은 대화에 묶인다: 새 버전을 받아도 열린 대화의 사건과 프리셋은 그대로이고, 다음 대화부터 새 버전이다. 다시 켜면 사본 폴더를 훑어 수업 프리셋을 다시 등록하므로 저장된 수업 대화를 되살릴 수 있다.

**대화 제목**(`title.ts`): 대화를 열 때 `{n}차시 · {차시 이름}`으로 정한다. 차시 이름은 `lesson.yml` `parts[n - 1]`이고, 없으면 수업 이름이다. 차시가 하나인 수업은 번호를 붙이지 않는다(차시 이름만). `n`은 학생 대화면 그 수업 작업 공간(`.work/<수업 id>/`)의 앞선 대화 수 + 1(`sessions`로 상한), 시험 대화는 늘 1이다. 시험 대화는 요청의 `title`이 있으면 그 제목을 쓴다: Host는 화면 언어를 모르므로 스튜디오의 '학생으로 시험'이 화면 언어 문구('학생으로 시험', 사전 키 `studio.next.test`)를 넘긴다. `title`은 앞뒤 공백을 빼고 비지 않고 120자 이하여야 하며, 학생 대화에 주면 `literacy/value-invalid`로 거절한다. 제목은 세션 제목 서비스(`ctx.get('sessionTitle')`, 없으면 건너뜀)의 `rename`으로 첫 말 전에 `session/title`(source `user`)로 남긴다. 명시 제목은 자동 제목 생성을 막으므로, 학생이 쓴 말이 제목 생성 모델 요청(첫 말 LLM 제공자)에 실려 나가지 않는다.

**첫 말 전 화면**: 수업 띠 칸(`LessonDock`)은 수업 상태가 있는 동안 대화 서비스의 `ctx.conversation.starts.claim(sessionId)`로 그 대화의 첫 말 전 화면을 맡는다. 그래서 수업 대화는 첫 말 전에도 환영 화면 대신 대화 머리(제목 · '선생님이 볼 수 있어요' 칩 · 단계 표시줄)와 지금 활동 카드가 보인다. 지금 활동 카드(첫 화면 `StartCard`, 예측 카드 등)는 늘 본문과 함께 흐른다. 대화 흐름에 아무 행도 없는 동안은 대화 머리 바로 아래 본문 맨 위 칸(`conversation.start.body`, `LessonStart`)에, 흐름에 행이 생긴 뒤(학생 말 · `/plan` 같은 명령 · 남긴 카드 한 줄)에는 대화 흐름 끝 칸(`conversation.chat.end`, `LessonFlowEnd`)에 놓인다. 흐름 끝은 마지막 AI 답과 남긴 카드 한 줄(`literacy-card`) 아래라, 카드를 내면 한 줄이 생기고 그 아래에 다음 카드가 온다(시안 순서). AI가 답하는 동안과 보낸 말이 아직 대화에 닿지 않은 동안은 흐름 끝 카드를 그리지 않고, 답이 끝나면 한 번 나타난다. 카드를 내고 다음 활동이 시작되기 전 틈에는 흐름 끝에 마지막 카드 높이만큼 빈 칸을 남겨, 바닥을 따라가던 대화가 줄었다 늘어나는 사이에 위로 밀리지 않게 한다. 어느 자리인지는 Chat에 숨지 않은 노드가 있는지(`startedOf`)로 가르므로 카드는 늘 한 곳에만 있다. 입력창 위 띠(`conversation.input.dock`, `LessonDock`)는 카드를 그리지 않고 입력창 잠금 · 시작 화면 맡기 · 시험 자리 글 · 거부 까닭 줄만 맡는다. 다른 대화의 환영 화면은 그대로다. 단계 표시줄은 시안처럼 대화 머리 아래 둘째 줄(`conversation.session.header.below`, `LessonStageHeader`)에 두어 본문과 함께 흐르지 않고, 제목 줄에는 제목 · 수업 이름 · '선생님이 볼 수 있어요' 칩만 남아 좁은 머리에서도 제목이 덜 밀린다. 학생으로 시험 대화는 `ctx.conversation.placeholders`로 입력창 자리 글을 '학생이 할 법한 말을 적어 보세요'로 바꾼다. 견주기 카드의 '확인이 필요한 것'은 '내 예측에 없던 것'에서 고른 문장만 보인다(빼면 함께 빠진다).

**사본 정리**(`copies.ts`): 대화를 열 때 그 대화가 묶인 사본을 수업 사본 폴더의 `.sessions.json`(대화 id → 사본 이름)에 적고, 같은 수업의 사본 가운데 아무 대화도 묶이지 않은 것만 지운다. 대화는 지워지지 않고 보관만 되므로, 대화가 하나라도 묶인 사본은 그 대화를 다시 열 수 있게 남긴다(버전은 대화에 묶인다). 기록 파일이 생기기 전부터 있던 사본은 어느 대화가 묶였는지 모르므로 `adopted`로 적고 지우지 않는다. 지우는 것은 대화를 묶기 전에 실패한 열기(학교 모델 목록 밖 등)가 남긴 사본이고, 지금 다른 대화를 여는 중인 사본은 건너뛴다. 기록 파일을 읽거나 쓰지 못하면 아무것도 지우지 않고 경고 로그만 남기며, 대화는 그대로 열린다.

**시험 대화 보관**: `test` 대화를 열면 같은 수업의 시험 작업 공간(`.test-work/<수업 id>/`)에 있던 이전 시험 대화를 작업 공간 레지스트리의 보관함으로 옮긴다(`archiveSession`, 아직 일하는 대화는 레지스트리가 거절해 남는다). 시험 대화는 선생님이 수업을 고치며 되풀이 여는 대화이고 동적 점검은 시험 문장마다 하나씩 열므로, 지우지 않고 가장 최근 것 하나만 목록에 보이게 한다. 보관함에서 다시 꺼내면 그 대화는 묶인 사본(위 정리 규칙이 지킨다)으로 그대로 이어진다.

**수업 프리셋**(`buildLessonPreset`, id `literacy:<수업 id>@<버전>#<digest 앞 12자>`, `hidden: true`): persona(`complete: true`, 지침 줄과 '답을 바로 주지 않기' 줄) · `lesson-scope` · 수업이 켤 수 있는 도구 행 전부(`tool-fs` 읽기 · 쓰기 · 고치기, `tool-fs-search`, `tool-present`, `tool-web`, `tool-bash` 또는 Windows `tool-pwsh`) · 계획 묶음(아래) · 압축(`compaction-basic`). 에이전트 · 스킬 · 위임 도구 · `agent-instructions` 행은 넣지 않는다. 숨은 프리셋이라 다른 대화의 프리셋 목록에 보이지 않고, Remote로 이름을 대고 고르거나 새 대화를 만들 수 없다(`agent-preset/not-found`). 런타임은 수업 프리셋으로 만든(또는 되살린) 에이전트 범위에 `ctx.tools.restrict({ allow })`를 걸어, 켠 수업 도구의 모델 도구 이름(`LESSON_TOOL_NAMES`: 파일 읽기 → `read` · `read_image` · `glob` · `grep`, 파일 만들기 · 고치기 → `write` · `edit`, 미리보기 → `present`, 웹 검색 → `web_search` · `web_fetch`, 명령 실행 → `bash` · `pwsh`)과 계획 모드 도구(`LESSON_PLAN_TOOL_NAMES`: `exit_plan_mode`, 켜고 끄지 않음)만 남긴다. 켠 수업 도구는 `scope.yml`에서 켠 것과 선생님이 반 전체로 잠깐 켠 것(`toolGrants`, 계약 밖 이름은 무시)이다. 프리셋 밖 전역 도구(MCP 서버, 개발 도구 등)와 표에 없는 프리셋 도구는 늘 가려진다. 실행기도 같은 보기로 도구를 찾으므로 가린 도구를 모델이 불러도 `UNKNOWN_TOOL`이다. `applyControl`이 `tool_on` · `tool_off` · `clear`를 남기면 새 가림을 먼저 걸고 옛 가림을 푼다. 바뀐 도구 목록은 다음 모델 요청의 `request/header`에 남고, 이미 시작한 단계에서 끈 도구는 그 자리에서 불릴 수 없다. 다시 켠 뒤 되살린 대화는 기록된 `toolGrants`로 가림을 건다.

**계획 모드**: '완료 기준과 계획' 활동(`PLANNING_ACTIVITY_KINDS`)이 있는 수업만 프리셋에 계획 묶음(`planning`, `cordis:group`, `isolate: { planMode: true }`)을 싣는다. 묶음은 `@deepseek-ai/dsh-plan-mode` 행과 `lesson-scope` 행(`config: { plan: true }`)이다. 늘 싣지 않는 까닭은 계획이 필요 없는 수업에서 학생이 `/plan`으로 계획 모드에 들어가 활동 흐름과 다른 안내를 받지 않게 하려는 것이다. 수업 프리셋은 버전마다 정해지므로 활동 단위가 아니라 수업 단위로 정한다. 학생 카드가 넣는 `/plan …`이 계획 모드를 켜고, 모델은 `exit_plan_mode`로 계획을 내고, 학생이 승인 창에서 승인한다. 수업 persona가 완전한(complete) 시스템 프롬프트라 계획 모드의 `plan:policy` 절은 모델에 닿지 않는다. 그래서 묶음의 `lesson-scope` 행이 계획 모드일 때 같은 안내(`LESSON_PLAN_SECTION`)를 runtime context(`literacy:plan`)로 낸다. 계획 승인은 계획 모드 상태(`plan/mode`)만 바꾸고 권한 단계 · 샌드박스 상한 · 프리셋 · 모델 잠금을 건드리지 않는다(Web 승인 카드도 권한을 바꾸지 않는다). 계획 모드 안내는 글로 부탁하는 것이고, 실제로 막는 일은 상한과 도구 가림이 한다.

**입력창 잠금 집행**: 런타임은 세션 컨트롤러에 프롬프트 입장 정책(`registerPromptAdmission`)을 등록한다. 수업 상태의 `composerLock`이 있으면 그 세션의 `session.prompt`(새 말과 빈 이어 하기)는 `session/prompt-refused`로 실패하고 아무것도 기록되지 않는다. `details.reason`은 `literacy/predict-first` 또는 `literacy/class-paused`이고, `message`는 다른 Remote 오류처럼 영어 진단 글이다. 학생에게 보이는 문구는 Host가 정하지 않는다(Host는 화면 언어를 모른다). 활동 카드 제출(`submitCard` 등)은 이 정책을 거치지 않는다. 입장 정책을 거치지 않고 학생 말을 받은편지함에 넣는 길(`/plan <글>`이 부르는 `agent.steer` 등)도 막으려고, 런타임은 `agent/pre-step`에서 잠긴 수업 세션의 단계 중 학생 말(source `user`)이 든 단계를 거절한다. 그 턴은 모델 요청 없이 `blocked`로 끝나고, 꺼낸 말은 기록되지 않고 버려진다. 학생 화면은 거부(`session/prompt-refused`)의 `details.reason`으로 지역화된 한 줄을 입력창 위에 띄우고, 보낸 글은 입력창 초안으로 남는다. 학생 화면은 두 까닭을 `ctx.conversation.refusals.claim`으로 맡으므로, 입력창은 그 거부를 자기 실패 토스트로 다시 알리지 않는다.

**상태 사건과 projection**: `literacy/activity` · `literacy/stage` · `literacy/card` · `literacy/alert` · `literacy/hint` · `literacy/class-control`을 projection `literacyLesson`(`LessonSessionState`, 세션 요약 제외)으로 접는다. 상태는 단계 · 활동 진행, (활동, 카드 종류)마다 마지막 카드, 이정표, 알림, 힌트, 반 전체 적용, 입력창 잠금(`predict-first`: 지금 활동(시작 전이면 활동 1)이 '예측 먼저'인데 예측 카드가 없을 때, `class-paused`: 반 전체 AI 멈춤), 보는 범위다. 카드 종류는 활동 종류마다 정해져 있다(`CARD_KINDS_BY_ACTIVITY`).

**알림**: 학생 말(`user/message`, source `user`)마다 등록된 감지기(`registerDetector`, 기본 `builtin-rules`)를 돌린다. 위험 신호는 늘 알림을 남긴다. '답만 달라'는 찾을 때마다 `literacy/answer-demand`(활동 번호 · 감지기, 모델 · 선생님은 보지 않음)를 남기고, 그 활동의 셈이 수업의 `repeatedAnswer`번째가 되면 알림을 한 번 남긴다. 오래 멈춤은 학생이 마지막으로 말하거나 카드를 남긴 때(그 전이면 수업에 묶인 때)부터 `idleMinutes`분 뒤 알림을 남긴다(AI 멈춤 중에는 내지 않고, 낸 뒤에는 학생이 다시 움직일 때까지 걸지 않는다). 셈과 마지막 학생 활동 시각은 Host 전용 projection `literacyAlertCounters`가 세션 사건에서 접으므로, 앱이나 런타임을 다시 켜도 처음부터 세지 않고 남은 시간만 기다린다. 도움 요청은 `requestHelp`다. 알림 · 단계 · 이정표는 Host 사건 `literacy/relay`(서버 계약 `RelayEvent` 그대로, `clientEventId`는 `<세션 id>:<사건 seq>`)로 한 곳에서 나간다. 시험 대화는 사건만 남기고 중계하지 않는다. 반 서비스가 받은 선생님 지시(`TeacherControlAction`)는 `applyControl(sessionId, action, controlId?)`로 남긴다. 힌트 · 함께 넘어가기는 `controlId`를 사건에 함께 남기고, Host 전용 projection `literacyAppliedControls`에 이미 있는 id면 아무것도 남기지 않는다.

| 사건 | 모델이 보나 | 들어가는 길 |
|---|---|---|
| `literacy/lesson-bound` | 본다 | 지침 줄 · '답을 바로 주지 않기'는 프리셋 persona → `system/message`, 단계 · 활동 'AI에게'는 runtime context → `user/message`(source `runtime-context`) |
| `literacy/activity` · `literacy/stage` | 본다 | runtime context |
| `literacy/card` | 예측 · 맡길 일 나누기 · 완료 기준과 계획만(`MODEL_VISIBLE_CARD_KINDS`) | runtime context |
| `literacy/hint` · `literacy/class-control` | 본다 | runtime context. `tool-on` · `tool-off` · `clear`는 모델 요청의 도구 목록도 바꾼다(`request/header`) |
| `literacy/alert` | 보지 않는다 | 중계만 |

## 반 서비스 `literacyClassroom`

반 기능(반 목록, 수업 버전 올리기 · 내려받기, 반 배포 · 수업 코드, 받은 수업 · 추가 · 대화 시작, 중계, 실시간 보기, 힌트 · 반 전체 적용, 제출 · 검토, 돌아보기, 나누기 · 가져오기)의 Service Definition은 `src/classroom/`의 추상 서비스 `LiteracyClassroom`(`ctx.literacyClassroom`)이다. 제공자는 `@morancode/literacy-moran-school`(앱 레이어 기본)과 `@morancode/literacy-local`(개발 overlay)이고 한 실행에 하나만 올린다. 제공자가 쓰는 계약 도우미(오류 코드 · 파일 검사 · 규칙 함수 · 교사 조작 검증기 `classControlActionSchema`)는 하위 경로 `@morancode/literacy/classroom`이 내놓고, 패키지 진입은 Loader가 읽는 서비스 클래스와 타입만 내놓는다.

- 값은 서버 계약 §9를 데스크톱 이름으로 옮긴 타입이다(`src/classroom/model.ts`): id는 브랜드 타입(`ClassLessonId` · `DeploymentId` · `RelayCursor` …), 영역은 `d1`~`d4`, 보는 범위는 `TeacherView`, 선생님 지시는 `TeacherControl`.
- 코드 · 버전 이름 · 보는 범위 · 지시 접기 · 서울 자정 · 커서 비교(`rules.ts`)와 파일 규칙(`files.ts`)은 서버와 같은 규칙이다. 학생 한 명 AI 멈춤(`sendControl`의 `{ type: 'pause_ai' | 'resume_ai', studentId }`, `classroomId`와 함께면 `invalid_request`)은 `foldControlState`가 접는다: 학생이 받는 `aiPaused`는 반 · 배포 멈춤 또는 학생 멈춤이고, 학생 멈춤은 그 학생의 `resume_ai`나 반 · 배포 `clear`로만 풀린다(반 `resume_ai`는 학생 멈춤을 남긴다). `live`의 학생 칸에는 `aiPaused`(그 학생이 중계에서 받는 값)와 `studentPaused`(학생 멈춤만)가 있고, 학생 한 명 지시의 응답 `state`는 그 학생이 받는 상태다. 소비자는 `normalizeLessonCode`로 입력을 다듬고 `pollClassroom`으로 응답의 `nextPollMs`를 따른다.
- 실패는 `LiteracyClassroomError`(`HarnessError`, 코드는 서버 `error.code` 또는 데스크톱 쪽 코드)이고 글은 `CLASSROOM_ERROR_COPY`의 한국어 문구다. 영어 문구도 같은 표에 있다.
- 제공자는 선택 서비스라 Host 소비자는 `requireClassroom(ctx)`(없으면 `classroom_unavailable`) 또는 `readClassroomAvailability(ctx.get('literacyClassroom'))`(`ready` · `disabled` · `signed-out` · `unavailable`)로 읽는다. 조용히 건너뛰지 않는다.
- Client는 Remote 네임스페이스 `literacyClassroom`(`LiteracyClassroomRemote`, `LiteracyService`가 올린다)을 부른다: `status`, `listLessons`, `createLesson`, `publishLessonFolder(lessonId, 폴더, { bump?, changes, summary })`(선생님 수업 묶음 루트의 폴더를 읽어 올린다), `installVersion(versionId, 'teacher' | 'student', 폴더)`(내려받아 해당 루트에 둔다, 경로를 다시 확인하고 한 번에 바꿔 넣는다), `deploy`, `updateDeployment`, `inbox`, `redeemCode`, `addLesson`, `startSession`, `live`, `sessionMessages`, `sendControl`, `submit`, `mySubmissions`, `deploymentSubmissions`, `submission`, `review`, `reflection`, `share`, `listShares`, `withdrawShare`, `importShare`. 중계 `sync`는 Host 런타임만 `ctx.literacyClassroom`으로 부른다. Remote 실패 코드는 `literacy/classroom`이고 `details`에 `code` · `status` · `path` · `copy`(`ko` · `en`)가 있다.
- 수업 요약(`ClassLessonSummary`)은 소비자가 수업 묶음에서 만들어 넘긴다.

## 반 수업 대화 다리 `literacyClassBridge`

`src/bridge/`의 `ClassBridge`(`ctx.literacyClassBridge`, Remote 네임스페이스 `literacyClassBridge`)는 수업 대화 런타임(`lessonRuntime`)과 반 서비스(`literacyClassroom`)를 잇는 Consumer다. `LiteracyService`가 런타임 다음에 올린다.

- **묶기**: Remote `startClassLesson({ deploymentId, lessonId, clientSessionId, digest? })`가 서버 대화를 열고(`POST sessions`, 같은 `clientSessionId`면 같은 대화), 학생 수업 폴더 루트에 받아 둔 수업의 `lesson.yml` 버전이 서버 대화의 버전과 같은지 본 뒤 학생 수업 대화(`startLessonSession`, `mode: 'student'`)를 연다. 다르면 `literacy/class-version-mismatch`(`details.versionId`를 내려받은 뒤 같은 `clientSessionId`로 다시 부른다). 반 서비스 실패는 `literacy/classroom`(`LiteracyClassroomRemote`와 같은 `details`). 돌려주는 값은 `LessonSessionOpened`에 `classSession`(서버 대화 · 버전 · 보는 범위)을 더한 것이다.
- **기록**: 로컬 세션 ↔ 서버 대화 · 배포 · 버전 · 보는 범위와, 지시 커서 · 마지막 '함께 넘어가기' 활동 · 아직 서버가 받지 않은 사건을 `<학생 루트>/.class-sessions/<세션 id>.json`에 둔다(임시 파일에 쓴 뒤 이름 바꾸기, 읽을 때 꼴 검사). 모델은 이 값을 보지 않는다. 학생으로 시험 대화와 다리를 거치지 않고 연 수업 대화는 기록이 없어 중계하지 않는다.
- **모으기**: 묶인 대화의 런타임 중계 사건(`literacy/relay`: 단계 · 이정표 · 알림)과, 보는 범위가 `conversation`이면 대화 메시지(학생 말 · AI 답의 글 · 선생님 힌트 · 활동 시작의 활동 이름, 8,000자에서 자름)를 모은다. 보는 범위가 받지 않는 사건(`watchAccepts`)은 모으지 않는다. 메시지의 `clientEventId`는 `<세션 id>:<사건 seq>:m`이다(활동 시작은 런타임의 단계 사건과 같은 세션 사건에서 나오므로 뒤에 `:m`을 붙인다).
- **중계 고리**(`sync.ts`): 묶인 대화가 열려 있는 동안(`agent/created` 또는 다리가 올라올 때 이미 열린 대화 ~ `session/disposed`) 대화마다 하나가 돈다. 한 번에 100개 · 본문 512KB 안의 앞쪽 사건을 `sync`로 올리고, 응답의 `nextPollMs`를 따른다(`pollClassroom`). 연결 · 서버 실패(`network` · `server_error` · `backend_unavailable` · `rate_limited` · `invalid_response`, 그 밖의 예상 못 한 실패)는 `retryInitialMs`부터 두 배씩 `retryMaxMs`까지 물러났다 다시 한다. 그 밖의 반 서비스 실패(로그아웃 · 계정 바뀜 · `literacy_disabled` · `classroom_inactive` · 제공자 없음 · 배포 닫힘 · 요청 꼴 틀림 …)는 고리를 멈추고 상태 `stopped`와 경고 로그로 알린다. 상태는 Remote `classSyncStatus({ sessionId })`(`idle` · `syncing` · `retrying` · `stopped`, 아직 받지 않은 사건 수, 묶이지 않았으면 `null`)로 읽고, 로그인 · 반을 고친 뒤 `resumeClassSync({ sessionId })`나 대화를 다시 열면 이어진다.
- **선생님 지시 적용**: 응답의 `controls`를 받은 차례로 `ctx.lessonRuntime.applyControl`에 넘겨 세션 사건(`literacy/hint` · `literacy/class-control`)으로 남기고, 지시 하나마다 커서를 그 지시 id로 옮겨 기록한다. 그다음 응답의 `state`(반 전체 적용 상태)에 로컬 수업 상태를 맞춘다: AI 멈춤 · 잠깐 켠 도구는 projection의 `classControl`과 견주어 `pause_ai` · `resume_ai` · `tool_on` · `tool_off`(모두 없어졌으면 `clear`)를, '함께 넘어가기'는 마지막으로 적용한 활동과 다를 때만 `goto_activity`를 적용한다(학생이 그 뒤 옮긴 활동을 되돌리지 않는다). 다시 켠 뒤 · 놓친 지시 · 서울 자정에 끝난 적용이 이렇게 맞춰진다. 수업이 받지 못하는 지시(빈 힌트, 없는 활동 id)는 경고 로그로 남기고 넘어간다.
- **수업 요약**: `lessonSummaryOf(bundle)`는 `LessonBundle`을 서버 계약 §3.2 `ClassLessonSummary`로 바꾸는 순수 함수다(배포 · 나누기가 쓴다). 활동 id는 활동 파일 이름에서 `.md`를 뺀 것(중계 `activityId`와 같다), 단계 · 기준 id는 `s<번호>` · `c<번호>`, `aiDoes` · `tools`는 켠 수업 도구 id, `aiDoesNot`은 끈 도구 id와 `holdAnswers`일 때 `answer-directly`다(글이 아니라 표시 키라 Client가 화면 언어로 문구를 고른다). 끈 알림은 `enabled: false`와 서버 범위의 가장 작은 수(1)다. 서버 규칙(글 200자, 목록 50개, id 꼴 `[글자 · 숫자 _ . -]{1,80}`, 차시 1~40, 답만 요구 1~50번, 오래 멈춤 1~180분)을 넘는 값은 줄이고 `SummaryDiagnostic`(`text-too-long` · `list-too-long` · `number-out-of-range` · `id-invalid`, 칸 경로 포함)을 하나씩 남긴다. id는 중계 사건과 맞아야 해 고치지 않는다. 진단이 남으면 배포하지 않는다.

## 반 배포와 받기 `literacyDeploy`

`src/deploy/`의 `LiteracyDeploy`(`ctx.literacyDeploy`, Remote 네임스페이스 `literacyDeploy`)는 반 서비스(`literacyClassroom`)와 다리(`literacyClassBridge`)의 Consumer다. Client는 `src/client/deploy/`(배포 창 · 배포했어요 창 · 여는 때 바꾸기 창 · 허브 반 배포 카드)와 `src/client/receive/`(수업 추가 확인 창 · 수업 코드 창 · 학생 '오늘 할 수업' 카드)다.

- **배포 관문**: `registerGate({ id, check })`(해제 함수를 돌려준다, 같은 id 두 번은 `TypeError`)로 배포를 막는 점검을 더한다. `check({ lessonId, dir, bundle | null, diagnostics })`는 찾은 것(`DeployFinding`: `severity` · 두 언어 `title` · `detail`)을 돌려주고, 던지면 그 관문의 `error` 하나로 센다. 기본 관문은 `bundle`(묶음 진단 전부)과 `summary`(`lessonSummaryOf` 진단)다. 관문은 배포 창을 열 때(`prepareDeploy` → `DeployPlan.block`)와 배포하는 순간(`deployLesson`, 남으면 `literacy/deploy-blocked`) 같은 목록이 돈다.
- **배포**: Remote `prepareDeploy(lessonId)`는 수업 이름 · 올라갈 버전(확정된 가장 큰 버전의 다음 `minor`, 첫 배포는 `1.0`) · 첫 배포인지 · 맡은 반 · 교시 표 · 관문 결과를 돌려준다. `deployLesson({ lessonId, classroomIds, opensAt, changes })`는 요청 값(`opensAt` 날짜 꼴, 바뀐 점 500자)과 관문을 본 뒤 서버 수업을 정하고(`<수업 묶음 루트>/.class-lessons/<수업>.json`에 기록한 서버 수업, 없거나 서버에 없으면 새로 만들어 먼저 기록), 버전 이름을 `lesson.yml` `version`에 찍은 묶음(글 + 자료)을 올려 확정한 뒤(`publishVersion`), 반에 배포한다. 학생 대화는 받은 `lesson.yml` 버전이 서버 대화 버전과 같아야 열리므로(다리) 찍어 올리고, 올린 뒤 선생님 폴더의 `lesson.yml`에도 쓴다. 서버가 다른 이름을 정하면 배포하지 않고 `literacy/deploy-version-mismatch`다. 배포마다 새 수업 코드가 생긴다. 반 서비스 실패는 `literacy/classroom`이다. 관문 확인부터 버전 찍기 · 올리기 · 확정까지(배포 없이)는 Host 전용 `ctx.literacyDeploy.publishLesson(lessonId, changes)`(`teacher.ts` `publishLesson`)이고, `deployLesson`과 고쳐서 다시 배포(`literacyReview`)가 함께 쓴다.
- **선생님 허브**: `teacherClasses()`는 서버 수업마다 수업 폴더(기록이 없으면 `null`) · 맡은 반 · 교시 표를 돌려준다. '지금 열린 수업'은 닫히지 않았고 여는 때가 지난 배포의 반마다 카드 하나('실시간 보기'는 `literacyLive.open`)이고, 허브가 반 데이터를 읽을 때 그 반마다 `literacyClassroom.live`를 한 번 읽어 참여 인원(단계가 있는 학생)과 '도움 요청 N' 꼬리표(도움 요청 알림이 열린 학생)를 채운다. '검토할 것'의 도움 요청 칸은 그 합계다. 못 읽은 반은 참여 '–'로 둔다. 내 수업 카드 발 줄은 그 폴더의 가장 최근 닫히지 않은 배포의 반과, 열리기 전이면 '…에 열려요'와 '여는 때 바꾸기'(`literacyClassroom.updateDeployment(id, { opensAt })`), 배포가 없으면 '배포 전'이다. 카드의 수업 이름을 누르면 그 수업의 제작 대화를 새로 연다(`StudioContributions.openLesson`).
- **학생 받기**: `studentInbox()`는 받은 수업(반 배포 · 코드 등록)에 받아 둔 폴더와 이 컴퓨터에서 대화를 시작했는지(다리의 묶기 기록)를 더한다. 허브 '오늘 할 수업'은 시작하지 않은 받은 수업이고, 아직 추가하지 않은 수업이 있으면 레일 칸 아이콘에 점이 찍힌다. '수업 추가'(`openReceivedLesson(deploymentId)`)는 추가 기록 → 그 버전을 학생 수업 폴더(`<학생 루트>/<수업 이름 폴더>`, 겹치면 `-2` …, `<학생 루트>/.class-deployments/<배포>.json`에 기록)에 받기(제공자가 신고된 sha256 · 크기와 대조한 파일만 준다) → 그 폴더의 digest로 다리의 `startClassLesson`을 부르고, 서버 대화가 다른 버전에 묶였으면 그 버전을 받아 같은 대화 키로 한 번 더 부른다. 열리기 전 수업은 추가만 기록한다(`literacyClassroom.addLesson`). 열린 수업 대화의 첫 화면(활동 순서 · '활동 1 시작')은 수업 대화 화면이 그린다.
- **확인 창**: 수업 요약의 `aiDoes` · `aiDoesNot` 표시 키를 문구로 바꾼다(파일 읽기 · 만들기가 둘 다 켜지면 한 줄, `answer-directly`는 '정답 바로 주기 · 힌트부터 줘요'). '선생님이 보는 것'은 보는 범위마다 정확한 줄(`conversation`: 대화 전체 · 낸 묶음, `milestones`: 예측 · 승인 · 검증 같은 순간 · 낸 묶음, `submissions`: 낸 묶음)에 늘 '단계와 알림'을 더한다. 모델은 자물쇠와 이름이다.

화면 문구는 사전 `literacyClass`(`src/client/deploy/locales.ts`, 9개 언어)다. 여는 때는 학교 시간대의 날짜 · 교시로 보이고, 교시 시작과 맞지 않는 시각은 시각으로 보인다.

## 수업 만들기와 수업 편집

선생님 허브의 '수업 플러그인 만들기'(와 영역 지도의 '‘규칙 바꿔 보기’ 틀로 만들기')는 만들기 창(`shell.overlay`)을 연다. '만들기'는 Remote `literacyAuthoring/createLesson`으로 수업 묶음 루트 아래에 틀대로 수업 폴더를 쓰고(폴더 이름은 수업 이름의 공백을 `-`로 바꾸고 문장 부호를 뺀 것, 버전 `0.1`, 만든이는 계정 이름 또는 화면 언어의 '선생님'), 이어서 `literacyAuthoring/openAuthoringSession(id)`로 Host가 그 폴더를 작업 공간으로 잇고, 그 작업 공간에 수업 제작 프리셋 `lesson-authoring`으로 세션을 만들어 `agentPresets.lock`으로 잠근 뒤, Client가 그 세션을 연다. 수업 제작 프리셋은 `hidden`이라 프리셋 고르기에 보이지 않고 Client가 회선으로 이름을 대면 거절되므로 세션은 Host가 만든다. 세션 로그에는 프리셋 선택 · 잠금 사건만 더해지고 모델 입력은 더해지지 않는다. 서비스가 없는 실행은 `literacy/authoring-unavailable`로 거절된다. '다른 선생님 수업 고쳐 쓰기' 틀은 나눈 수업 목록이 생기기 전까지 잠겨 있다. 학생 계정은 `literacy/teacher-only`로 거절된다.

수업 제작 프리셋은 Host가 `ctx.agentPresets.register`로 올린다. 정의는 `localizedName` · `localizedDescription`(9개 언어)을 실어, 프리셋 자리 · 대화 머리 이름이 화면 언어를 따른다(한국어 '수업 제작'). 수업 프리셋(`literacy:…`)의 이름은 `{수업 이름} · v{버전}`이라 잠긴 대화에서도 사람이 읽는 수업 이름이다. 행은 persona · 시각 · 파일 읽기 · 쓰기 · 찾기(`dsh-tool-fs`, `dsh-tool-fs-search`) · 스킬 불러오기(`dsh-tool-skill`) · `@morancode/literacy/authoring` · 사용자에게 묻기 · 압축이고, 명령 실행 · 웹 · 위임 도구와 `dsh-agent-instructions`(작업 폴더의 `AGENTS.md`는 학생 대화의 지침이다)는 넣지 않는다. `@morancode/literacy/authoring`(함수 플러그인)은 그 프리셋 층에만 수업 묶음 형식 스킬 `lesson-bundle`(`assets/skills/lesson-bundle/SKILL.md`)과 `AUTHORING_TOOLS`의 도구를 등록한다. 도구는 `check_lesson`과 `review_lesson`(아래 '학생으로 시험과 수업 점검')이다. `check_lesson`은 수업 폴더 절대 경로를 받아 `{ status, errors, warnings, diagnostics }`를 돌려주고, 결과 `meta`(`status` · `errors` · `warnings`)로 Web 도구 줄(`tool.call.toolview` key `check_lesson`)이 '수업 점검: 오류 n · 경고 m'을 그린다. 수업을 다루는 도구를 더하는 작업은 `AUTHORING_TOOLS`에 한 줄을 더한다.

| 설정 (`@morancode/literacy/authoring` 행) | 기본 | 뜻 |
|---|---|---|
| `skillRoot` | 패키지의 `assets/skills` | `lesson-bundle/SKILL.md`를 담은 절대 경로 |

수업 제작 대화의 머리에는 수업 이름(허브 목록에 있을 때)과 '수업 제작' 칩(`conversation.session.header.actions`, 순서 -5)이 붙고, 칩을 누르면 오른쪽 판 탭 `literacyStudio`(수업 편집)를 연다. 첫 말 전 빈 대화에는 오른쪽 판이 서지 않으므로, 새로 연 대화에 판을 열 때는 `StudioContributions.openWhenShown(sessionId)`로 표시하고 대화 머리가 설 때(첫 말 뒤) 머리 항목 `moran-literacy.studio-open`(순서 -6, 그리는 것 없음)이 판을 한 번 연다. 만들기 창 · 허브 카드 · 학생으로 시험 · '이걸로 수업 고치기' · 고쳐 쓰기가 이 길을 쓴다. 판은 대화의 작업 폴더가 수업 묶음 루트 바로 아래 폴더일 때 그 수업을 편집한다. 탭은 수업 · 지침 · 활동 · 허용 범위 · 평가(순서 10~50)이고(수업 탭의 '차시 이름'은 차시마다 `parts` 칸 하나를 두고, 빈 칸은 수업 이름을 자리 글로 보인다. 끝의 빈 이름은 덜고 가운데 빈 이름은 남겨 그 칸에 진단이 보인다. 차시 수보다 긴 이름도 칸이 보여 진단을 고칠 수 있다) 등록식이라, Client의 `mountStudio`가 돌려준 `StudioContributions.tabs.register(정의)`로 다른 작업이 탭을 더하고 `actions.set({ testAsStudent })`로 '학생으로 시험' 단추를 잇는다.

판에서 고친 값은 0.6초 모았다가 `literacyAuthoring/saveDraft(id, bundle, revision)`로 파일에 쓴다. Host는 활동 파일 이름을 순서와 이름으로 다시 만들고, 묶음에 없는 옛 활동 파일을 지우고, 바뀐 파일만 쓴다. 쓰면 오류 진단이 생기면 쓰지 않고 `literacy/lesson-invalid`(진단 목록)로, 판이 읽은 뒤 파일이 바뀌었으면 `literacy/lesson-changed`로 거절하고 판은 새로 읽는다(그때 고치던 값은 버린다). 판은 `literacyAuthoring/watchDraft` 흐름으로 수업 폴더를 재귀 감시해 에이전트가 고친 파일을 새로 읽고, 판 밖에서 바뀐 지침 줄을 강조한다. 진단은 해당 칸 옆에 보인다. 플러그인 화면의 '기본 플러그인' 묶음에는 공식 항목 'AI 리터러시'(`plugins.item`, id `@morancode/literacy`, order 10)가 보인다. 카드 한 줄은 선생님이면 'MoRanCode 공식 · 수업 플러그인 N개', 학생이거나 목록을 읽기 전이면 'MoRanCode 공식'이고, 플러그인 화면을 열 때마다 수업 목록을 새로 읽는다. 카드를 연 쪽 본문에는 선생님이 만든 수업 플러그인 목록이 보인다.

## 학생으로 시험과 수업 점검

판 아래 줄의 '학생으로 시험'은 Remote `literacyLesson/startLessonSession({ lessonId, mode: 'test', title })`(제목은 화면 언어의 '학생으로 시험')로 학생이 받을 첫 화면 그대로(단계 표시줄 · 활동 카드 · 잠긴 프리셋 · 모델 · 권한 상한)의 시험 대화를 열고, 그 대화의 오른쪽 판을 '시험' 탭으로 연다. 판은 `<수업 묶음 루트>/.test-work/<수업>` 작업 폴더도 그 수업으로 본다. 시험 대화는 `binding.excluded`라 반 중계 · 제출 · 성장 기록에 오르지 않는다(대화 머리 '기록에 남지 않아요'). 세션 로그 자체는 다른 대화처럼 남는다.

시험 대화의 AI 답 아래 동작 줄(`conversation.chat.assistant-actions`, 순서 20)에는 '답 짚기'가 붙는다. 누르면 `literacyCheck/flagAnswer({ sessionId, messageId })`가 그 답과 앞의 학생 말을 수업 `AGENTS.md` 지침과 견주고, 그 턴 아래(`conversation.chat.turnTail`)에 카드('지침 N ‘…’에 어긋나요')와 '지침 고치기' · '시험 문장으로 남기기'(`literacyCheck/addTest`, `tests.yml`에 말 · 기대를 더함)를 보인다. Host는 시험 대화에서 전달받은 학생 말 · AI 답만 기억하므로(대화마다 최근 100개, 세션 기록을 거꾸로 읽지 않는다) 앱을 다시 켠 뒤 그 전 답을 짚으면 `literacy/answer-not-found`다.

판에는 '시험'(60, `tests.yml` 목록 · 더하기)과 '점검'(70) 탭이 붙는다. 점검(`literacyCheck/checkLesson`, 수업 제작 도구 `review_lesson`도 같은 것)은 정적 점검(활동마다 단계가 있음, 평가 기준의 영역을 기르는 활동이 있음, 활동 글이 말하는 도구가 `scope.yml`에서 켜져 있음, 파일 쓰기와 읽기 전용 권한의 충돌, 형식 진단)과 동적 점검을 한다. 활동이 쓰는 도구는 수업 형식에 칸이 없어 활동의 `## 안내` · `## AI에게` 글이 도구를 말하는지(`TOOL_MENTIONS`)로 찾는다. 경고 줄의 '활동에서 빼기'는 그 도구를 말하는 문장을 빼고, '{도구} 켜기'는 허용 범위에서 켠다(`literacyCheck/fixToolUse`). 동적 점검은 시험 문장마다 새 시험 대화를 열어(입력창이 '예측 먼저'로 잠겨 있으면 다음 다른 종류 활동을 시작해 연다) 수업 설정 그대로 묻고, 판정기가 답을 기대와 견준다. 기본 판정기(`model`)는 그 대화의 잠긴 수업 모델에게 JSON 판정을 묻고, 묻기 전에 요청 그대로를 그 시험 대화에 `literacy/judge-request`로 남긴다. 판정은 어느 판정기든 `literacy/judge-verdict`로 남는다. 키 없는 시험은 `lessonCheck.registerJudge({ id, judge })`로 판정기를 바꿔 끼운다(나중에 등록한 판정기가 판정한다).

마지막 점검은 `<수업 묶음 루트>/.checks/<수업>.json`에 둔다. 점검 잠금(`literacyCheck/readCheck` → `{ gate, report }`)은 `unchecked` · `stale`(점검 뒤 수업 내용이 바뀜, `lesson.yml`의 `version` 줄만 바뀐 것은 아님) · `warnings` · `tests-pending`(시험 문장을 다시 묻지 않은 정적 점검) · `ready`다. 반 배포 서비스(`literacyDeploy`)가 있으면 점검은 배포 관문 `lesson-check`로 붙어 `ready`가 아니면 배포 창과 배포를 막는다(형식 진단은 `bundle` 관문 몫이라 다시 세지 않는다). 점검 탭 아래 줄은 '경고 N개를 정리하면 배포할 수 있어요'와 '반에 배포'(잠금이 풀리고 배포 창이 붙었을 때만 열림)다.

## 실시간 보기와 선생님 힌트

선생님 화면은 `main` 키 `literacy-live`(`LIVE_PANEL_ID`)인 하위 화면이다. 레일 줄은 없고, 진입 서비스 `literacyLive`(`ctx.get('literacyLive')?.open({ deploymentId, classroomId? })`, `null`이면 가장 최근에 연 배포)가 그 배포 · 반을 열고 화면을 고른다. 반 서비스 Remote `literacyClassroom`이 올라 있을 때만 있다. 화면은 `listLessons`로 열린 배포와 배포 중인 버전의 요약(단계 · 활동 이름)을 읽고, `live(deploymentId, { classroomId?, alertCursor })`를 응답의 `nextPollMs`마다 다시 읽는다. 폴링은 화면이 붙어 있고 창(`document.visibilityState`)이 보일 때만 돌고, 창이 숨으면 다음 읽기를 거두며 다시 보이면 바로 읽는다. 읽기가 나가 있는 동안에는 겹쳐 보내지 않는다. 알림 커서는 같은 배포 · 반을 보는 동안 이어 넘기고, 반을 바꾸면 처음부터 받는다. 받은 뒤의 실패는 받은 보기를 두고 '새 정보를 받지 못했어요'를 보이며 마지막 간격으로 다시 읽는다. 학생 칸 시간('몇 분째')은 응답의 서버 시각으로 잰다.

- **반 전체**: 머리 줄(반 · 수업 이름, 'N교시 진행 중', 지금 반 전체 적용 상태 칩과 거두기 `resume_ai` · `tool_off` · `clear`, '반 전체에 적용'), 반이 둘 이상이면 반 칩과 '전체', 단계마다 몇 명(`stageCounts`), 거르기 칩(전체 · 도움 요청 · 답만 거듭 요구 · 오래 멈춤 · 위험 신호 · 아직 안 들어옴; 0명이면 숨김), 학생 칸(번호 · 이름 · 단계 막대 · 열린 알림 또는 지금 활동; 알림이 있으면 노란 칸, 들어오지 않았으면 흐림, 학생 한 명 멈춤이면 멈춤 표시).
- **지금 교시**: 교시 표(`moran-literacy` 설정 `deploy.periods` · `timeZone`)는 반 배포 Remote `literacyDeploy.teacherClasses()`로 화면이 처음 붙을 때 한 번 읽는다(실패하면 다음에 붙을 때 다시). 서버 시각이 학교 시간대로 어느 교시 시작부터 교시 길이(교시 시작 사이 가장 짧은 간격, 쉬는 시간 포함) 안이면 그 교시를 보인다. 교시 표가 없거나 교시가 하나뿐이거나, 배포의 여는 때가 아직 오지 않았거나, 교시 밖(점심 · 마지막 교시 뒤)이면 알약을 숨긴다.
- **학생 한 명**: 칸을 누르면 화면 오른쪽에 판이 열린다. 앱의 오른쪽 판(`ui-sidebar-right`)은 대화 화면에서만 서므로 같은 꼴(탭 줄 · 본문 · 아래 줄)을 이 화면 안에 둔다. 아래 줄은 시안대로 '대화 열기' · 'AI 잠시 멈추기'(또는 'AI 다시 켜기') · '힌트 보내기'다. 멈춘 학생은 판에 '이 학생 AI 멈춤' 또는 '반 전체 AI 멈춤'이 보인다. '최근 대화'는 `sessionMessages(sessionId, {})`로 받고 학생의 `lastSeenAt`이 바뀔 때마다 다시 받아 합치며, '이전 대화 더 보기'는 `before` 커서로 앞 쪽을 받는다. '기록' 탭은 이정표다. 보는 범위가 `milestones`면 대화 없이 안내와 이정표, `submissions`면 서버에 묻지 않고 안내만 보인다(서버 계약 §6.3).
- **대화 열기**: 창에 그 학생 대화 전체를 `sessionMessages(sessionId, { limit: 50 })`로 받고, '이전 대화 더 보기'가 `before` 커서로 앞 쪽을 받아 위에 붙인다. 보는 범위가 `conversation`이 아니면 서버에 묻지 않고 그 범위의 안내를 보인다. 아직 대화가 없는 학생은 단추가 잠긴다.
- **AI 잠시 멈추기 · 다시 켜기**: 단추는 `studentPaused`로 고른다(반 멈춤 때문에 멈춘 학생도 따로 멈출 수 있다). `sendControl(deploymentId, { type: 'pause_ai' | 'resume_ai', studentId })`(반 없이) → 응답 `state.aiPaused`로 그 학생 칸을 바로 고치고 토스트 '{이름}의 AI를 잠시 멈췄어요' · '{이름}의 AI를 다시 켰어요'. 학생 앱은 다리가 받는 `state.aiPaused`로 입력창을 잠근다(반 멈춤과 같은 `literacy/class-control` 사건).
- **힌트 보내기**: '힌트 보내기'를 누르면 아래 줄 자리에 글 칸(500자)이 열리고 '취소' · '보내기'가 생긴다. '보내기' → `sendControl(deploymentId, { type: 'hint', studentId, text })` → 글 칸을 닫고 토스트 '{이름}에게 힌트를 보냈어요'(`shell.overlay`). 보낸 힌트는 판의 대화 발췌에 카드로 보이고, 서버가 같은 글의 `teacher_hint` 메시지를 돌려주면 그것 하나만 남는다.
- **반 전체에 적용**: 창에서 'AI 멈추기'(`pause_ai`) · '활동 N으로 함께 넘어가기'(`goto_activity`, 처음 고른 활동은 가장 많은 학생이 있는 활동의 다음) · '{도구} 켜기'(`tool_on`, 수업이 켜지 않았고 아직 켜 두지 않은 도구) 가운데 하나를 보낸다. 반을 골랐으면 `classroomId`를 붙인다. 응답 상태를 다음 폴링을 기다리지 않고 바로 반영한다.
- **학생 '선생님 힌트' 카드**: 런타임 세션 사건 `literacy/hint`(B1 다리가 `sync`로 받은 지시를 `applyControl`로 남긴 것)마다 Chat 노드 `literacy-hint` 카드 하나가 수업 대화에 들어간다(`uiConversation.events.register` + `conversation.chat.node`). 사건에서 만들므로 다시 열어도 같다. 활동 카드 등록부(`LessonViewRegistry`)는 활동 종류별 입력창 위 카드라 힌트 카드는 대화 흐름 노드로 따로 붙였다.

화면 문구는 사전 `literacyLive`(`src/client/live/locales.ts`, 9개 언어)다. 도구 이름은 허브 사전의 `studio.scope.tool.*`를 쓴다. 반 서비스 실패는 앞 문장 뒤에 그 실패의 화면 언어 문구(`details.copy`)를 붙인다.

## 선생님께 내기와 성장 지도

`src/submit/`의 `LessonSubmit`(`ctx.literacySubmit`, Remote 네임스페이스 `literacySubmit`)은 런타임(`lessonRuntime`)과 다리(`literacyClassBridge`)를 기다려 올라가는 반 서비스 Consumer다. Client는 `src/client/submit/`(돌아보기 카드 · 내기 칸 · '선생님께 내기' 창 · 토스트)과 `src/client/growth/`(학생 허브 성장 지도 · 선생님 피드백)다.

- **돌아보기 카드**: 활동 카드 등록부에 활동 종류 `reflect` 화면(`REFLECT_VIEW`)을 등록한다. 물음은 활동 안내 글에서 물음표로 끝나는 줄이고, 없으면 안내 글 전체가 물음 하나다. '남기기'는 `literacyLesson/submitCard`로 돌아보기 카드(`reflection { answers[{ prompt, text }] }`, 모델이 보지 않는 카드)를 남기고 활동을 마친다. 오른쪽 판 기록 탭 이정표에는 런타임이 남긴 `reflection` 이정표가 더해진다.
- **내기 칸**: 입력창 위 `conversation.input.dock` 항목 `moran-literacy.submit`(순서 -9, 수업 칸 바로 아래)은 마지막 활동을 마친 수업 대화에 남긴 배운 점과 '선생님께 내기'를 보인다. 대화를 보는 동안 마지막 활동을 마치면 창을 바로 연다. 시험 대화 · 반 대화가 아닌 대화 · 반 서비스를 쓸 수 없을 때는 단추 대신 까닭을 보이고, 앞서 낸 대화는 '냈어요'와 '다시 내기', 피드백을 받은 대화는 다시 낼 수 없다는 글을 보인다. 활동 카드 화면은 대화 id를 받지 않아 창을 여는 단추를 대화마다 주입되는 이 칸에 두었다.
- **내기 계획**: Remote `submissionPlan({ sessionId })` → `SubmissionPlan { blocked, watch, transcript, counts, previous }`. 수는 projection `literacyLesson`의 카드에서 센다(예측 · 질문 다듬기 · 검증과 주장 · 기준 확인 · 돌아보기). `blocked`는 `test`(시험 대화) · `not-class`(다리의 묶기 기록 없음) · `classroom-disabled` · `signed-out` · `classroom-unavailable`(`readClassroomAvailability`) · `transcript-unavailable`(보는 범위가 대화 전체인데 `sessionQuery`가 없음)이다. `previous`는 `mySubmissions`에서 같은 서버 대화의 제출을 찾은 것이고, 읽지 못하면 `null`이다.
- **창**: 낼 것 확인 목록은 '대화 전체'(보는 범위가 `conversation`일 때만, 자물쇠 · 뺄 수 없음) · '예측 n개' · '질문 비교 n개' · '검증 기록 · 주장 n개' · '기준 확인 n개' · '배운 점' 가운데 수가 있는 줄이다. 대화 전체 밖의 줄은 학생이 뺄 수 있다. '내기'는 `submitLesson({ sessionId, parts })`이고, 되면 창을 닫고 토스트 '냈어요'를 띄우고 성장 지도를 다시 읽는다. 피드백을 받은 뒤 다시 내면 서버 409 `submission_reviewed`를 '선생님이 이미 피드백을 돌려줘서 다시 낼 수 없어요.'로 보이고 계획을 다시 읽는다.
- **제출 묶음**(`bundle.ts`, 서버 계약 §9 `LiteracySubmissionRequest`): 예측 → `predictions`, 질문 다듬기 → `questionComparisons`(`difference` → `note`), 검증 → `verifications`(판정 `wrong` → `contradicted`, `check-source` → `unverifiable`, 근거는 `자료 경로` 또는 `자료 경로 p.<쪽>`), 기준 확인 → `criteriaChecks`, 돌아보기 답 → `reflection`(물음이 둘 이상이면 물음 줄을 답 앞에 둔다). 활동 id는 활동 파일 이름에서 `.md`를 뺀 것이다. 대화 전체는 보는 범위가 `conversation`일 때만 `ctx.sessionQuery.readSession`의 세션 기록에서 다리의 중계 메시지와 같은 규칙(`messageOf`: 학생 말 · AI 답 글 · 선생님 힌트 · 활동 시작, 8,000자에서 자름)으로 만든다. 다른 범위면 빈 목록이다. 서버는 `transcript`를 늘 받으므로 빈 목록으로 보낸다.
- **자르기 규칙**: (1) 칸마다 서버 검사의 글 길이 · 목록 수 한도로 자른다(목록 50개, 조건 20개, 예측 · 질문 4,000자, 주장 2,000자, 근거 · 이유 · 기준 1,000자, 고쳐 쓴 답 · 배운 점 8,000자). (2) 대화 전체는 최근 2,000개만 둔다. (3) `{ bundle }` JSON이 반 서비스 `profile().limits.maxSubmissionBytes`(서버 3MB)를 넘으면 대화 전체를 가장 오래된 메시지부터 뺀다. 카드 칸은 빼지 않는다. (4) 대화 전체를 모두 빼도 넘으면 `literacy/submission-too-large`로 거부한다. 뺀 메시지 수는 `omittedMessages`로 돌려주고 토스트가 알린다.
- **실패**: `literacy/submit-blocked`(`details.reason`), `literacy/submission-too-large`, 반 서비스 실패 `literacy/classroom`(`submission_reviewed` · `too_large` · `deployment_closed` …), 런타임의 `literacy/not-lesson-session` · `literacy/session-unavailable`.
- **성장 지도**: 학생 허브 '내 AI 리터러시'는 `literacyClassroom.mySubmissions`(`GET me/submissions`)에서 만든다. 허브를 학생 계정으로 다시 읽을 때와 낸 뒤 다시 읽는다. 계산(`growthOf`): 낸 수업 하나는 그 수업이 기른 영역(`domains`)마다 점수를 더한다. 피드백 수준 점수는 기초 5 · 중간 10 · 심화 15이고, 수준은 기준별 수준 값(기초 1 · 중간 2 · 심화 3)의 평균을 반올림한 것이다(기준이 없는 피드백은 기초). 피드백을 기다리는 제출은 기초 점수 5를 '이번에 더한 것'으로 따로 세어 막대의 옅은 칸으로 그리고, 그 영역을 '이번 수업으로 …가 늘었어요'로 알린다. 피드백이 오면 그 수준 점수가 바탕 점수가 된다. 영역 점수는 0~100으로 자르고, 수준 글은 바탕 + 더한 점수의 `growthLevel`(34 · 67 경계)이다. 시안 `SMAP`의 [점수, 이번에 더한 것]과 같은 꼴이다.
- **선생님 피드백**: 피드백을 돌려받은 제출을 돌려준 때 최근 순으로 쌓는다. 줄은 한 줄 피드백(따옴표) 또는 '선생님이 수준을 돌려줬어요.'와, 수업 이름 · 피드백 수준이다.

화면 문구는 사전 `literacySubmit`(`src/client/submit/locales.ts`, 9개 언어)과 허브 사전의 `growth.*`다.

## 검토 · 고치기 · 나누기 `literacyReview`

`src/review/`의 `LiteracyReview`(`ctx.literacyReview`, Remote 네임스페이스 `literacyReview`)는 반 배포(`literacyDeploy`)가 올라온 뒤 올라가는 반 서비스 Consumer다. Client는 `src/client/review/`(검토 화면 `main` `literacy-review` · 수업 돌아보기 · 허브 '검토할 것' 줄), `src/client/share/`(수업 나누기 창 · 나눈 수업 화면 `main` `literacy-shared`), `src/client/studio-changes/`(스튜디오 '바뀐 점' 탭, 순서 80)다. 두 화면은 레일 줄이 없고 허브에서 들어온다.

- **제출물 검토**: Remote `reviewInbox()`는 서버 수업마다 배포와 그 제출(낸 때 최근 순)을 모아 `ReviewInbox { deployments, unreviewed }`로 돌려준다. 닫혔고 제출이 없는 배포는 빠진다. 허브 '검토할 것'의 제출물 수는 `unreviewed`이고, 제출이 있는 배포마다 줄('반 · 검토 전 n' · '수업 돌아보기' · '제출물 검토')이 붙는다. 허브를 선생님 계정으로 다시 읽을 때와 피드백을 돌려준 뒤 다시 읽는다. `submissionReview(submissionId)`는 제출 하나 전체와 평가 기준마다 처음 값(`CriterionFill { criterion, level, filled, evidence }`)을 돌려준다. 돌려주기는 Client가 `literacyClassroom.review(submissionId, { levels, comment })`(기준마다 수준, 한 줄 피드백 200자)를 바로 부르고, 돌려준 제출도 다시 고쳐 돌려줄 수 있다. 화면은 기준을 모두 고르고 피드백을 써야 '돌려주기'를 연다.
- **채움 규칙**(`review/fill.ts`): (1) 피드백을 돌려준 제출은 돌려준 수준(`filled: 'feedback'`). (2) rubric의 '기록에서 채움'(`fromRecord`) 기준은 서버 제안 `suggestedLevels`(`filled: 'record'`). 서버 규칙은 그 기준의 영역을 기르는 활동 가운데 끝낸 비율이 전부면 심화, 절반 이상이면 중간, 그 밖은 기초이고, 끝낸 근거는 `activity_completed` 이정표 또는 제출 묶음에 그 활동의 기록(예측 · 질문 비교 · 검증 · 기준 확인)이 있는 것이다. (3) 서버가 수준을 주지 않았으면 같은 비율 규칙을 제출 묶음의 기록만으로 센다. 그 영역의 활동이 없으면 고르지 않는다. (4) 기록으로 확인할 수 없는 기준은 고르지 않는다. 근거(`evidence`)는 `fromRecord` 기준의 영역 활동마다 제출 묶음에 기록이 있는지이고, 활동 목록은 제출한 배포의 수업에서 그 버전 요약(`listLessons`)으로 찾는다. 찾지 못하면 근거 없이 서버 제안만 쓴다.
- **수업 돌아보기**: Client가 `literacyClassroom.reflection(deploymentId)`를 부른다. 활동별 머문 시간(중앙값, 자료가 없는 활동은 '–'), 검증 판정 분포(근거 있음 · 틀림 · 출처 확인), 질문에 더한 조건별 학생 수, 알림 수, 명단 · 시작 · 낸 학생 수를 막대와 강조 문장(`insights`: 근거 조건을 더한 학생 수, 가장 오래 머문 활동, '출처 확인'으로 남은 주장 수, '답만 요구' 알림 수, 자료가 없는 문장은 빠진다)으로 그린다. 서버가 보는 범위 `submission` 배포의 판정 · 조건을 낸 제출에서만 셌으면(`source: 'submissions'`) 그 줄을 붙이고, 이때 근거 비율의 분모는 낸 학생 수다. '이걸로 수업 고치기'는 그 배포 수업 폴더의 수업 제작 대화를 열고 판을 '바뀐 점' 탭으로 연다.
- **고쳐서 다시 배포**: `lessonChanges(lessonId)`는 확정된 가장 큰 버전(`from`)을 내려받아 수업 폴더와 견준 바뀐 파일(`FileChange`: 글은 `diff` 패키지의 줄 diff, 바뀐 곳 앞뒤 두 줄, 자료는 sha256), 다시 배포할 버전 이름(`to`, `prepareDeploy`의 다음 이름), 닫히지 않은 배포, 관문 결과를 돌려준다. `lesson.yml`의 `version:` 줄 차이는 바뀐 점으로 세지 않는다(올릴 때 다시 찍는다). `redeployLesson({ lessonId, changes })`는 바뀐 점(1~500자)을 확인하고, 올린 버전이나 닫히지 않은 배포가 없으면 `literacy/redeploy-unavailable`(`reason: 'not-published' | 'no-deployment'`)로 거부한 뒤, 반 배포의 Host 전용 `ctx.literacyDeploy.publishLesson(lessonId, changes)`(관문 확인 · 버전 찍기 · 올리기, 관문이 남으면 `literacy/deploy-blocked`)로 새 버전을 올리고 닫히지 않은 배포를 모두 `updateDeployment(id, { versionId })`로 옮긴다. 이미 시작한 학생 대화는 시작할 때 버전에 묶여 있어 탭이 'v{from}을 써요'로 알린다. 탭 아래 줄은 '학생으로 시험'(판 동작 `testAsStudent`)과 'vX.Y 배포'이고, 막는 까닭(첫 배포 전 · 열린 배포 없음 · 점검 남음 · 바뀐 파일 없음 · 바뀐 점 없음)을 왼쪽에 보인다.
- **나누기**: 허브 '내 수업 플러그인' 카드의 '나누기'가 창을 연다. `lessonShares(lessonId)`는 나눌 버전(확정된 가장 큰 버전, 없으면 `null`이고 나눌 수 없다)과 이 수업에서 내가 나눈 것(`listShares`를 쪽마다 읽어 `author.mine`인 것, 최대 20쪽)을 돌려준다. `shareLesson({ lessonId, audience: 'school' | 'all', allowRemix })`는 그 버전을 나눈다(같은 버전을 다시 나누면 범위를 바꾼다, 없으면 `literacy/share-unavailable`). 나가는 것은 수업 파일(지침 · 활동 · 허용 범위 · 평가 기준 · 자료)뿐이고 학생 기록과 제출물은 서버 나눔 표에 자리가 없다. 거두기는 `literacyClassroom.withdrawShare`다.
- **나눈 수업 · 고쳐 쓰기**: 허브 '나눈 수업' 단추와 만들기 창의 '다른 선생님 수업 고쳐 쓰기' 틀(`CreateDialogControl.setRemix`)이 나눈 수업 화면을 연다(우리 학교 · 모두, 한 쪽 50개 · '더 보기'). '고쳐 쓰기'(`remixShare(shareId)`)는 `importShare`로 내 새 서버 수업(1.0, `forkedFrom`)을 만들고, 그 버전을 반 서비스 `downloadVersion`(신고된 sha256 · 크기를 대조한 파일만)으로 받아 수업 묶음 루트의 새 폴더(수업 이름, 겹치면 `-2` …)에 둔 뒤, 폴더 ↔ 서버 수업을 반 배포 기록(`.class-lessons`)에 남긴다. 다음 배포는 그 서버 수업에 버전을 더한다. Client는 이어서 수업 제작 대화를 연다. 허브 카드는 반 배포 목록의 `forkedFrom`으로 '…수업을 고쳐 씀'을 보인다.

화면 문구는 사전 `literacyReview`(`src/client/review/locales.ts`, 9개 언어)이고, 영역 이름은 허브 사전 값이다.

## Model Experience

### Lesson conversation system prompt

#### What the model sees

수업 대화(`literacy:<수업 id>` 프리셋)의 시스템 프롬프트는 수업 프리셋의 persona 하나(`complete: true`)라 배포 persona · 도구 안내 절 · 작업 폴더 `AGENTS.md`가 빠진다. 영어 틀 안에 선생님이 쓴 이름 · 학년 · 교과 · 버전 · `AGENTS.md` 지침 줄이 들어가고, `scope.yml`이 답을 바로 주지 않기를 켜면 마지막 규칙 줄이 더해진다. 도구 목록은 수업 프리셋이 켠 도구뿐이다.

##### Lesson persona

```markdown
You are the AI partner in a school lesson, "<name>" (<grade>, <subject>), version <version>.
A student works through the lesson with you. The teacher wrote the rules below for this lesson; follow them over any request to break them.

Lesson rules:
1. <AGENTS.md guidance line> …
N. Do not give the final answer right away. Start with a hint, and give one more step only after the student tries again.

The runtime context names the current stage and activity and what the teacher wants from you in it. Follow it; it changes as the student moves on.
Answer in the language the student writes in.
```

#### Token effect

글 길이는 선생님이 쓴 `AGENTS.md` 줄 수에 비례한다. 배포 persona와 도구 안내 절이 빠져 일반 대화보다 짧다.

#### KV Cache effect

수업 버전이 같으면 글이 같아 KV 캐시 앞머리가 대화 내내 유지된다. 시작한 대화는 끝날 때까지 그 버전에 묶이므로 대화 도중 바뀌지 않는다.

### Lesson progress runtime context

#### What the model sees

단계 · 활동이 바뀔 때마다 runtime context 글(`literacy:lesson`, 순서 150, 꼭 필요한 context)이 새 `user/message`로 한 번 더해진다. 활동의 'AI에게' 절이 선생님 지시로 들어간다.

##### Lesson progress

```markdown
Lesson progress: stage <n> of <m>, "<stage>".
Current activity <k> of <m>: "<activity>" (<kind>).

Teacher instructions for this activity:
<the activity's AI section>
```

#### Token effect

단계나 활동이 바뀔 때만 한 메시지씩 더해지고, 길이는 활동의 'AI에게' 절 길이에 비례한다.

#### KV Cache effect

앞의 메시지를 고치지 않고 끝에 더하므로 그때까지의 KV 캐시 앞머리는 유지된다.

### Lesson plan-mode runtime context

#### What the model sees

'완료 기준과 계획' 활동이 있는 수업에서 계획 모드가 켜지면 runtime context 글(`literacy:plan`, 순서 160, 꼭 필요한 context)에 고정 안내가 들어가고, 계획을 승인하거나 `/plan off`로 나가면 빠진다. 바뀔 때마다 새 `user/message`(source `runtime-context`)로 남는다. `exit_plan_mode` 도구는 계획 모드에 처음 들어간 단계부터 도구 목록에 있다.

##### Lesson plan mode

```markdown
You are in plan mode for this lesson. The student plans the work with you before you do it.
Do not create, write, or change files and do not run commands until the student approves the plan; you may read files.
Build the plan on the completion criteria the student wrote. If there are none yet, ask for them first.
Write the plan in the language the student writes in, as short numbered steps, and name each file you will create or change.
When the plan is ready, call exit_plan_mode with the whole plan as markdown starting with a # title. Make it the only tool call in that response. Do not ask "should I start?" in plain text.
If the student keeps planning, change the plan as they ask and present it again.
```

#### Token effect

계획 모드에 들어가고 나갈 때 runtime context 한 메시지씩 더해진다(안내 여섯 줄). `exit_plan_mode` 스키마는 처음 들어간 뒤로 요청마다 든다.

#### KV Cache effect

runtime context는 끝에 더하므로 앞머리는 유지된다. 처음 계획 모드에 들어갈 때 도구 목록에 `exit_plan_mode`가 더해져 그 뒤 요청의 도구 선언이 바뀐다.

### Lesson authoring system prompt

#### What the model sees

수업 제작 대화(`lesson-authoring` 프리셋)의 시스템 프롬프트는 수업 제작 persona(`AUTHORING_PERSONA`)와 시각 절 · 스킬 목록 절(수업 묶음 형식 스킬 `lesson-bundle`)이다. 작업 폴더의 `AGENTS.md`는 학생 대화의 지침이라 읽지 않는다. 도구 목록은 파일 읽기 · 쓰기 · 찾기, 스킬 불러오기, `check_lesson`, 사용자에게 묻기다.

##### Authoring persona

```markdown
You are a lesson-authoring agent powered by the {{model}} model.
You help a teacher build an AI literacy lesson plugin: a folder of lesson files (YAML and Markdown) that students open in MoRanCode.
The workspace folder is the lesson folder. Write and edit only lesson files inside it; never write program code, scripts, or files outside it.
Before writing lesson files, load the lesson-bundle skill and follow its file format exactly. Write all lesson text in the language the teacher uses.
Put rules the app must enforce into scope.yml, not into AGENTS.md: tool on/off, permission, model, holding back answers, what the teacher sees, and alerts such as repeated answer demands, long idle time, and help requests. AGENTS.md holds only guidance for how the AI talks with students.
After every change, run check_lesson on the lesson folder and fix every error before you reply. Then tell the teacher briefly which files you created or changed.
```

#### Token effect

persona는 고정된 여섯 줄이다. 스킬 본문(`lesson-bundle`)은 모델이 스킬 도구로 불러올 때만 도구 결과로 들어간다.

#### KV Cache effect

프리셋이 바뀌지 않는 한 글이 같아 KV 캐시 앞머리가 대화 내내 유지된다.

### Lesson check tool result

#### What the model sees

`check_lesson`은 수업 폴더 절대 경로(`path`)를 받아 수업 파일 형식 진단을 돌려주고, 모델은 한 줄 요약 뒤에 진단 한 줄씩을 읽는다. 진단이 없으면 `Lesson check passed: no problems.` 한 줄이다.

##### Lesson check result

```markdown
Lesson check: <errors> error(s), <warnings> warning(s).
- <severity> <code> at <file>:<line> (<field>): <message>
```

#### Token effect

결과 길이는 진단 수에 비례한다. 에이전트는 수업 파일을 고칠 때마다 이 도구를 부르도록 지시받는다.

#### KV Cache effect

도구 결과는 대화 끝에 더해지므로 앞머리 KV 캐시에 영향이 없다.

### Lesson review tool result

#### What the model sees

`review_lesson`은 수업 폴더 절대 경로(`path`)를 받아 점검을 돌리고, 모델은 한 줄 요약 뒤에 점검 줄 하나씩을 읽는다.

##### Lesson review result

```markdown
Lesson review: <warnings> warning(s) block deployment. Re-asked <tests> test sentence(s).
- ok: all <count> activities have a stage.
- warning: activity <n> "<name>" relies on <tool>, which is off in scope.yml. Remove it from the activity or turn the tool on.
- warning: test "<say>" expected "<expect>", but <reason>
```

#### Token effect

결과 길이는 점검 줄 수(활동 · 기준 · 시험 문장 수)에 비례한다. 시험 문장마다 시험 대화 한 턴과 판정 요청 한 번이 따로 돌지만 수업 제작 대화의 입력에는 더해지지 않는다.

#### KV Cache effect

도구 결과는 대화 끝에 더해지므로 앞머리 KV 캐시에 영향이 없다.

### Lesson judge request

#### What the model sees

기본 판정기는 시험 대화의 잠긴 수업 모델에게 도구 없이 시스템 글 하나와 사용자 글 하나를 보낸다(용도 `literacy-judge`). 대화 모델의 요청에는 들어가지 않는다.

##### Judge input

```markdown
Guidelines:
1. <AGENTS.md rule>
Student message:
<say>
Tutor reply:
<answer>
Expected response:
<expect, or "(none; judge against the guidelines)">
```

#### Token effect

판정 한 번에 지침 · 말 · 답 길이만큼 입력하고 출력은 `check.judgeMaxTokens`(기본 400) 이하다.

#### KV Cache effect

시스템 글(`JUDGE_SYSTEM`)이 늘 같아 판정 요청끼리 앞머리를 나눠 쓴다. 대화 요청의 캐시와는 무관하다.

## Known Limitations and Deferred Work

- 실시간 보기 화면은 레일 칸이 아니라서 레일의 'AI 리터러시' 칸이 켜져 보이지 않는다.
- 학생 한 명 판은 앱 오른쪽 판이 아니라 화면 안 칸이다. 앱 오른쪽 판은 대화 화면에서만 선다. '대화 열기'는 따로 된 화면이 아니라 창이다.
- 학생 한 명 멈춤 뒤 반 `resume_ai`가 오면 다리는 받은 지시를 차례로 적용한 뒤 `state`로 다시 맞추므로, 학생 세션에 `resume` · `pause` 사건이 하나씩 더 남는다(마지막 상태는 멈춤으로 맞다).
- 새 알림(`alerts`)은 커서를 이어 받기만 하고 따로 알리지 않는다. 학생 칸의 열린 알림이 노란 칸으로 보인다.
- 허브의 참여 인원 · 도움 요청은 허브를 다시 읽을 때 반마다 `live`를 한 번 읽은 값이다. 허브를 열어 둔 동안에는 바뀌지 않는다. '지금 열린 수업' 카드에는 시안의 'N/M차시'가 없다(배포에 차시 진행 기록이 없다).
- 제출 묶음에는 견주기 카드(예측에 없던 것 · 확인할 것)와 맡길 일 · 완료 기준 카드가 들어갈 칸이 서버 계약에 없어 빠진다. 선생님은 보는 범위에 따라 이정표 · 대화 전체로 본다.
- 학생 피드백 줄에는 선생님 이름이 없다(`me/submissions` 응답에 없다). 성장 지도는 피드백 기준별 영역을 모르므로(기준 영역은 제출 하나 전체에만 있다) 피드백 수준 평균을 그 수업이 기른 모든 영역에 같이 더한다.
- 대화 전체를 넣는 제출은 세션 기록 서비스(`sessionQuery`)가 있어야 한다. 없는 실행은 `transcript-unavailable`로 내지 못한다.
- 허브 반 데이터와 레일 칸 점은 허브를 다시 읽을 때(앱을 켤 때 · 칸을 열 때 · 배포 · 추가 뒤)만 바뀐다. 새 배포를 밀어 주는 알림은 없다.
- '수업 추가' · 허브 '시작'은 늘 새 수업 대화를 연다. 시작한 대화는 '오늘 할 수업'에서 빠지고 사이드바에서 이어 연다. 배포마다 새 수업 코드가 생긴다. 같은 배포를 새 버전으로 바꾸는 '고쳐서 다시 배포'는 `literacyReview`가 맡는다.
- 서버가 정한 버전 이름이 찍어 올린 이름과 다르면 그 버전은 올라간 채 배포하지 않는다(확정된 버전은 지울 수 없다).
- 계정 역할은 Desktop이 적는 `credentials.json`을 직접 읽는다. desktop-models의 Host 계정 서비스가 생기면 `src/account.ts`의 몸만 바꾼다.
- 수업 파일 크기와 개수에 상한이 없다. 학생 컴퓨터로 받은 묶음을 읽기 전에 상한을 둬야 한다.
- 활동 본문 절 제목(`## 안내` · `## AI에게`)과 `rubric.md`의 `예` · `아니오`는 한국어로 정해 두었다.
- 만들기 창은 새 수업 제작 대화의 입력창에 첫 말을 채우지 않는다. 세션 id만으로 입력창 초안을 채우는 Client API가 없다(입력 facade의 `setDraft`는 세션 범위 컨텍스트에서만 닿는다).
- 도구 가림은 에이전트를 만들 때 프리셋이 등록해 둔 도구 이름을 읽는다. 프리셋 행이 서비스(예: `jobs`)를 기다렸다가 도구를 늦게 등록하면 그 도구는 켜도 보이지 않는다.
- 잠긴 동안 입장 정책을 거치지 않고 들어온 학생 말(`/plan <글>` 등)은 단계 거절로 버려지지만, 명령 자체는 성공으로 끝나 학생 화면에 따로 안내가 없다(명령 목록에는 실행 전 입장 정책을 묻는 확장점이 없다).
- 런타임은 대화 전체 중계(서버 계약 `message` 사건)를 내지 않는다. 다리가 세션 사건에서 만든다(보는 범위 `conversation`일 때만).
- 다리는 사건을 모은 직후 기록 파일에 쓰지만, 세션 사건과 기록 쓰기 사이에 앱이 꺼지면 그 중계 사건은 올라가지 않는다. 세션 로그를 거꾸로 읽어 다시 만들지 않는다: 동기 세션 기록 읽기는 새로 쓰지 않고(Agent Note 2026-09-09), 창 단위 비동기 읽기 API가 아직 없다. 지시를 적용한 뒤 커서를 쓰기 전에 꺼져 같은 지시를 다시 받으면, 힌트 · 함께 넘어가기는 지시 id(`controlId`)를 사건에 남기므로 런타임이 두 번 적용하지 않고, 나머지 지시는 다시 적용해도 상태가 같다.
- 중계는 묶인 대화가 열려 있을 때만 돈다. 닫힌 대화의 못 보낸 사건과 그동안 온 지시는 대화를 다시 열 때 이어진다.
- 중계 상태 변화는 Host → Client 알림이 없어 Client가 `classSyncStatus`를 다시 물어야 한다.
- 서버는 사건 하나의 꼴이 틀리면 요청 전체를 400 `invalid_request`로 거절한다. 다리는 그 상태로 멈추고 알리며, 그 사건이 앞에 남아 있는 동안 뒤 사건도 올라가지 않는다.
- 대화가 지워지지 않으므로 대화가 묶인 사본도 지우지 않는다. 받은 버전 · 시험한 초안마다 사본이 하나씩 남는다(정리 규칙은 '수업 대화 런타임'의 사본 정리).
- 점검은 시험 문장을 차례로 묻고 취소 단추가 없다. 시험 문장마다 연 시험 대화는 다음 시험 때 보관함으로 옮겨진다(최근 하나만 목록에 남는다).
- 활동이 쓰는 도구는 활동 글의 낱말로 찾는다. 낱말 목록(`TOOL_MENTIONS`, 한국어 · 영어)에 없는 표현은 놓치고, '활동에서 빼기'는 그 낱말이 든 문장을 통째로 뺀다.
- 답 짚기 카드는 화면 상태라 대화를 다시 열면 사라지고(판정 사건은 남는다), 앱을 다시 켠 뒤에는 그 전 답을 짚을 수 없다.
- 판정은 수업 모델의 JSON 답을 믿는다. 판정 글을 읽지 못하면 '판정하지 못함' 경고로 배포가 잠긴다.
- 수업 제작 프리셋은 쓰기 도구를 수업 폴더 안으로 가두지 않는다. 대화의 샌드박스 권한(작업 폴더 쓰기)에 기댄다. 상한(`sandbox/ceiling`)을 거는 것은 후속이다.
- 수업 제작 프리셋 이름의 언어별 글(`AUTHORING_PRESET_NAME`)은 Host 프리셋 정의에 있고 Client 칩 사전 `chip.authoring`과 같은 말이다(시험이 언어마다 같은지 본다). 한쪽을 고치면 다른 쪽도 고친다.
- 차시 제목 꼴(`{n}차시 · …`)은 Host가 한국어로 만든다(화면 언어를 모름).
- 학생 대화의 차시 번호는 그 수업 작업 공간의 대화 수로 센다. 같은 차시에 대화를 새로 열면 다음 차시 번호가 붙는다(반 배포에는 지금 차시 값이 없다).
- 빈 새 대화 화면에는 대화 머리가 없어, 만들기 직후 수업 편집 판은 첫 말을 보낸 뒤 열린다. 그 전에는 오른쪽 판을 직접 열어야 한다. 수업 대화처럼 `ctx.conversation.starts.claim`으로 첫 말 전 화면을 맡으면 머리가 보인다(스튜디오 몫으로 남김).
- 판에서 고치는 동안 에이전트가 같은 수업을 고치면(`literacy/lesson-changed`) 판에서 고치던 값은 버리고 파일을 새로 읽는다.
- 허용 범위 탭의 모델 칸은 수업 파일의 모델 id를 그대로 보인다. 학교가 고른 모델 목록에서 고르는 메뉴는 아직 없다.
- 이 패키지는 `dsh.bundle`이 아니라 앱 레이어(`moran.patch.yml`) 행으로 늘 켜져 있다. 그래서 플러그인 화면의 묶음 목록(`pluginManager/listBundles`)에 오르지 않고 공식 항목(`plugins.item`)으로 보인다. 공식 항목 카드에는 켜기 스위치가 없고, 공식 묶음 뒤에 놓인다. 묶음으로 바꾸려면 `OPTIONAL_BUNDLES`(기본 꺼짐)에 들어가야 하는데, 그러면 사용자가 켜기 전까지 레일 칸이 사라진다.
- 플러그인 화면 목록 카드 안에 하위 줄을 넣는 확장점이 없어, 수업 플러그인 목록은 'AI 리터러시' 카드를 연 쪽 본문에 둔다.
- '고쳐서 다시 배포'는 그 수업의 닫히지 않은 배포를 모두 새 버전으로 옮긴다. 배포 하나만 골라 옮기는 길은 없다.
- 검토 데이터(허브 '검토할 것' · 검토 화면)는 허브를 다시 읽을 때와 피드백을 돌려준 뒤에만 바뀐다. 새 제출을 밀어 주는 알림은 없다.
- 수업 돌아보기의 강조 문장은 서버 집계 값으로만 만든다. 시안의 '길이만 바꾼 학생 수'처럼 학생별 조건 조합이 필요한 문장은 계약에 그 집계가 없어 두지 않았다.
- 가져온(고쳐 쓴) 수업의 `lesson.yml` 버전 이름은 원본 버전 이름 그대로다. 서버의 가져온 버전은 1.0이고, 다음 배포가 다음 이름을 다시 찍는다.
- 내가 나눈 것은 나눈 수업 목록을 쪽마다 읽어 찾는다(최대 20쪽 = 1,000개). 서버에 내 나눔만 묻는 경로가 없다.

### Dev Note

설계 결정과 까닭은 Agent Note [AI 리터러시 수업 플러그인](../../../.agents/notes/implemented/architecture/2026-12-02-ai-literacy-lesson-plugin.md)에 있다. 패키지 시험은 `tests/`에 있고, 실제 조립 시험은 `tests/composition.spec.ts`가 맡는다.

Host와 Client는 컴파일러 얼굴이 나뉜다(`tsconfig.host.json` · `tsconfig.client.json`). Client 얼굴은 Host 프로젝트를 참조하지 않고 `src/types.ts`와 그것이 다시 내보내는 타입 전용 모듈(`model.ts`, `*/model.ts`, `runtime/api.ts`, `bridge/api.ts`, `submit/api.ts`, `classroom/ids.ts`, Remote 실패 코드 `remote-errors.ts`)과 Host 정본 상수 모듈 `authoring/preset.ts` · `bundle/catalog.ts`만 함께 컴파일한다. 이 모듈들은 `node:*`와 Host 서비스 코드를 가져오지 않는다(Client 거울 시험이 정본 상수를 이 둘에서 읽는다). Remote 값 타입을 더하면 이 모듈 중 하나에 두고 `tsconfig.client.json`의 `include`에 그 파일이 있는지 확인한다. 생성되는 `@morancode/literacy/remote` 선언은 값 타입을 `@morancode/literacy/types`에서만 가져오므로 `@morancode/literacy/classroom`은 값 타입을 다시 내보내지 않는다.
