# @morancode/desktop-models

MoRanCode Desktop의 모델 프로바이더(행 `moran-models`, Host 쪽), 계정 서비스 `moranAccount`, 앱 레이어 `moran.patch.yml`을 담는다.

## 하는 일

- `moran` 라우트에 MoRan 게이트웨이(`<publicUrl>/api/cli`, OpenAI 호환) `LlmAdapter`를 올린다.
- 모델 목록: `GET /api/cli/session`의 별칭. 아는 별칭은 `ultrafast, superfast, fast, basic, deep, superdeep` 순서, 모르는 별칭은 서버 순서로 뒤에 둔다(CLI `sortMoranAliases`와 같은 규칙에 `superfast`를 더했다). 선택기에는 `ultrafast, superfast, basic, deep, superdeep`만 이 순서로 올린다(사용자 결정 2026-11-30, `superfast`는 2026-12-15, `PICKER_ALIASES`). 지금 `superfast`는 연수 코드 계정만 받는다. 서버가 그 가운데 일부만 주면 준 것만 올린다. `fast`, 모르는 별칭, `purpose`가 `aux`·`vision`인 별칭과 `vision_alias`는 목록에서 빼고 호출은 받는다.
- 가상 모델 id `aux`·`vision`은 서버의 그 `purpose` 별칭으로 바꿔 부른다. 레이어의 `session-title-llm`이 `moran/aux`를 쓴다.
- 레이어는 플러그인 관리(`plugin-manager`, `ui-plugin-manager`, `ui-settings-plugins`), 설정의 모델 탭(`ui-settings-models`), 다른 모델 제공자(`llm-pi-ai`)를 켜 둔다. 플러그인을 설치하거나 다른 제공자를 더하면 그쪽 주소(npm 레지스트리, 제공자 API)로 나간다.
- 로그인 없이 연 실행(`MORAN_DESKTOP_LOCAL=1`, Desktop 셸이 정한다)에서는 레이어가 `moran-models` 행을 끄고 `session-title-llm`의 `provider`·`model`을 비운다. 그 실행의 모델은 설정의 모델 탭에서 더한 제공자뿐이다.
- 레이어의 `workspace-controller` 행은 환경 변수 `MORAN_DOCUMENTS_DIR`가 있으면 그것을 문서 폴더로 쓴다(Desktop이 OS 문서 폴더를 넣고, 격리 실행은 자기 폴더를 넣는다). 없으면 Host가 OS 문서 폴더를 찾고, 기본 작업 폴더는 `<문서>/MoRanCode/my-workspace`다.
- 레이어의 `sandbox-policy`·`approval` 행은 환경 변수 `DSH_PERMISSION_MODE`가 없을 때 새 대화 기본 권한을 `danger-full-access`(전체 권한, 승인 정책 `never`)로 둔다. `permission` 행은 덮지 않으므로 설정 › 일반 › 권한에서 바꾼 기본값 저장이 그대로 된다.
- 호출: `POST /api/cli/chat/completions`(`stream: true`, `stream_options.include_usage`, `session_id`). 글·추론(`reasoning_content`/`reasoning`)·도구 호출 조각·사용량·끝난 까닭을 MoRanCode 청크로 바꾼다.
- 첫 목록을 받으면 저장된 기본 모델이 `moran`이 아닐 때 `basic`(없으면 `ultrafast`, 없으면 첫 것)으로 한 번 저장하고 `llm/models-updated`를 다시 보낸다. 연수 코드 계정은 `ultrafast`·`superfast`·`deep`만 받으므로 가벼운 `ultrafast`가 기본이다.

## 자격 증명

- `<MORAN_HOME 또는 QWEN_HOME 또는 ~/.moran>/credentials.json`을 요청마다 읽는다. 토큰은 `authorization` 헤더에만 싣고 `process.env`·설정·로그·오류 글·세션 로그에 넣지 않는다. 서버 오류 글에 토큰이 들어 있으면 `[redacted]`로 지운다.
- `DSH_HOME`이 `<MORAN_HOME>/accounts/<key>/desktop` 꼴이면(폴더를 옮기지 못한 실행에서는 옛 이름 `dsh`) 파일의 `publicUrl`·`username`으로 계산한 키와 대조한다. 다르면 부르지 않고 "앱을 다시 시작" 오류를 낸다. 그 꼴이 아니면(개발용 웹 Host) 대조를 건너뛴다.

## 계정 서비스 `moranAccount`

`moran-models` 행이 같은 fiber에 올리는 Cordis 서비스(Service Definition과 Provider: `src/account.ts`의 `MoranAccount`). 로그인 없이 연 실행에서는 레이어가 이 행을 끄므로 서비스가 없다. 소비자는 `ctx.get('moranAccount')`로 읽고, 없으면 계정이 없는 실행으로 다룬다.

- `current(): Promise<MoranAccountSnapshot | undefined>`: `{ userId, username, name, role, organization, classroom }`. `role`은 `teacher`·`student`, `classroom`은 `{ id, name } | null`, 나머지 선택 필드는 없으면 `null`이다. 토큰·원점은 담지 않는다. 호출마다 `credentials.json`을 다시 읽는다. 로그인 정보가 없거나, 아이디나 두 역할 가운데 하나가 없거나, 계정별 `DSH_HOME`과 계정이 다르면 `undefined`다.
- `fetch(path, init?): Promise<Response>`: 이번 실행 계정의 원점으로 요청을 보낸다. `path`는 `/`로 시작하는 같은 원점 경로여야 한다. 토큰은 `authorization` 헤더에만 싣고, 호출자가 준 `authorization`과 귀속 헤더는 덮어쓴다. 응답은 상태와 상관없이 돌려준다. 실패는 `MoranAccountError`(`HarnessError`)이고 코드는 `MORAN_SIGNED_OUT`·`MORAN_ACCOUNT_CHANGED`·`MORAN_INVALID_PATH`·`MORAN_NETWORK`다. 글에는 토큰을 넣지 않는다. `init.signal`로 취소하면 `fetch`의 취소 오류를 그대로 던진다.
- 계정 전환은 앱 재시작으로만 일어나서 바뀜 알림은 없다. 실행 중 CLI가 다른 계정으로 로그인하면 `current()`는 `undefined`, `fetch`는 `MORAN_ACCOUNT_CHANGED`다.
- `userId`·`classroom`은 데스크톱이 로그인할 때 `credentials.json`에 더하는 선택 필드다(`version` 1 그대로, CLI는 읽지 않는다). CLI가 다시 로그인해 파일을 새로 쓰면 빠지므로 `null`일 수 있다. 서버의 현재 반이 필요하면 `fetch('/api/cli/session')`으로 묻는다.

## 오류

| 응답 | 코드 | 글 |
|---|---|---|
| 자격 증명 없음, 401 | `ACCOUNT_TOKEN_INVALID` | 다시 로그인 안내. 데스크톱 앱에서는 `desktop-shell`(`src/client/reauth.ts`)이 이 코드로 끝난 새 턴을 보고 셸의 다시 로그인 대화상자를 띄운다(확인하면 로그인 정보를 지우고 환영 창으로 다시 시작) |
| 401 `training_expired` | `ACCOUNT_TOKEN_INVALID` | 연수 코드 기간(30일)이 끝났다는 안내. 셸의 다시 로그인 대화상자는 그 실행이 연수 코드로 열렸고 기간이 지났으면 기간 끝남 문구로 뜬다 |
| 계정 바뀜 | `ACCOUNT_TOKEN_INVALID` | 앱을 다시 시작 |
| 402 `training_limit` | `HTTP_402`(`status: 402`) | 서버 글(연수 코드 30일 기간의 모델별 한도). `QUOTA`로 내면 채팅 UI가 고정 문구로 덮고 예산 카드를 띄우므로 다른 코드로 낸다. 기본 재시도 대상이 아니다 |
| 그 밖의 402 | `QUOTA`(`status: 402`) | 서버 글 |
| 403 `classroom_inactive` | `HTTP_403` | 선생님께 물어보기 |
| `unknown_alias`·`alias_forbidden` | `MODEL_UNSUPPORTED` | 서버 글 |
| 컨텍스트 초과 글 | `CONTEXT_WINDOW_EXCEEDED` | 서버 글 |
| 429 | `RATE_LIMIT`(`retry-after` 반영) | 서버 글 |
| 502 `upstream_rejected` | `HTTP_502` | 새 대화 안내 |
| 그 밖의 5xx, 스트림 안 오류 | `SERVER` | 서버 글 |
| 네트워크 | `TRANSPORT` | 원점만 담은 안내 |

`AUTH`·`ACCOUNT_SIGN_IN_REQUIRED`는 쓰지 않는다. 채팅 UI가 그 코드를 DeepSeek용 고정 문구로 바꾸기 때문이다.

## 개발용 fixture 모드

`MORAN_MODELS_FIXTURE=1`이면 서버·자격 증명 없이 선택기의 별칭 전부를 준다. `NODE_ENV=production`이거나, 모듈 경로가 `.asar` 안이거나, 위쪽 폴더에 `.git`이 없으면(설치된 앱) 무시한다. fixture 모드의 호출은 `MODEL_UNSUPPORTED`로 실패한다.

## Model Experience

### Request context and condition

#### What the model sees

이 패키지는 모델이 읽는 글을 더하지 않는다. 런타임이 투영한 요청을 OpenAI chat 메시지로 옮길 뿐이다: 맨 앞 system 글은 첫 `system` 메시지 하나로 합치고, 중간의 system·developer 글은 `<system-reminder>` user 메시지로, 어시스턴트 추론은 `reasoning_content`로 돌려보낸다. 이 라우트는 입력을 `text`만 받는다고 알리므로 이미지는 런타임이 글자 자리표시로 바꾼다. 도구 선언은 늘 완전한 목록이다(`toolUpdate`를 알리지 않는다).

## Known Limitations and Deferred Work

- `/api/cli/session`은 반 이름만 주어 `classroom.id`는 늘 `null`이다. 서버가 `classroom.id`를 보내면 데스크톱 로그인이 그대로 저장한다.
- `classroom`·`userId`는 로그인 때 저장한 값이다. 실행 중 반이 바뀌거나 CLI가 파일을 다시 쓰면 다음 데스크톱 로그인까지 낡거나 빠진다.

- vision 다리가 없다. 서버가 이미지를 받는 별칭을 주어도 이미지는 자리표시 글로 간다.
- 402의 MoRan 문구(개인 한도·학교 크레딧)는 `QUOTA` 코드 때문에 채팅 UI가 고정 문구로 바꾼다. `shell.quota-notice` 슬롯을 맡는 클라이언트 플러그인(2단계 `moran-budget`)이 필요하다.
- 401 뒤 환영 창(다시 로그인)으로 돌려보내는 흐름은 셸 몫이다. 이 패키지는 오류 글만 낸다.
- 안내 글은 한국어 한 벌이다(Host 쪽에 로케일이 없다).
- 목록 캐시 30초·실패 캐시 5초·갱신 간격 5분은 상수다. `Config`를 두려면 `@deepseek-ai/schemastery` 의존(설치)이 필요하다.
- 압축 요약(`compaction-basic`)은 프리셋 안 행이라 레이어가 닿지 않는다. 설정이 없으면 직전 요청의 대화 모델로 간다(`compaction-basic/src/summarizer.ts`).
