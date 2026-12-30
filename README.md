<div align="center">

<a href="https://www.moran.school">
  <img src="docs/assets/morancode-cloud.webp" alt="MoRanCode — 바이브코딩 첫걸음. 모모가 구름 위 마을을 바라보며 노트북을 펼칩니다." width="100%" />
</a>

<h1>MoRanCode</h1>

<p><strong>바이브코딩 첫걸음부터 교실 AI 리터러시 수업까지 — 탐험하며 배우고, 질문으로 설계하는 교육용 AI 코딩 에이전트</strong></p>

<p>모란월드에서 첫 웹앱을 만들고, 설계 인터뷰로 요구사항을 합의한 뒤, AI 리터러시 탭에서 반 전체 수업을 운영하세요.</p>

<p>
  <a href="apps/desktop/scripts/moran-changes.mjs"><img src="https://img.shields.io/badge/App-v1.0.145-b7465a?style=flat-square" alt="App v1.0.145" /></a>
  <img src="https://img.shields.io/badge/Electron-44-18181b?style=flat-square&logo=electron&logoColor=white" alt="Electron 44" />
  <img src="https://img.shields.io/badge/Node.js-%3E%3D24.9-18181b?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js >=24.9" />
  <img src="https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-18181b?style=flat-square" alt="Platform: macOS | Windows" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-b7465a?style=flat-square" alt="License: MIT" /></a>
  <a href="https://www.moran.school"><img src="https://img.shields.io/badge/moran.school-18181b?style=flat-square" alt="moran.school" /></a>
</p>

<p>
  <a href="#왜-morancode인가">왜 MoRanCode인가</a> ·
  <a href="#핵심-기능">핵심 기능</a> ·
  <a href="#모란월드-7장-34걸음-바이브코딩-여정">모란월드</a> ·
  <a href="#만들기-전에-질문하는-인터뷰">설계 인터뷰</a> ·
  <a href="#교실에서-쓰는-ai-리터러시">AI 리터러시</a> ·
  <a href="#아키텍처와-패키지-구성">아키텍처</a> ·
  <a href="#빠른-시작">빠른 시작</a>
</p>

</div>

---

## 왜 MoRanCode인가

일반 AI 코딩 채팅은 정답 코드를 빠르게 뽑아 주지만, 처음 만드는 사람과 교실에는 질문하고 검증하며 성장할 수 있는 구조가 필요합니다. MoRanCode는 바로 그 빈자리를 메우기 위해 설계한 데스크톱 앱입니다.

| 상황 | 일반 AI 코딩 채팅 | MoRanCode |
| --- | --- | --- |
| **첫 웹앱** | 빈 채팅창 앞에서 무엇을 물어야 할지 막막합니다 | **모란월드**의 7장 34걸음 여정으로 관찰 카드부터 생태 지도까지 직접 만듭니다 |
| **설계 · 변경** | 요청과 동시에 코드를 덮어써 의도와 달라지기 쉽습니다 | **인터뷰**가 한 번에 한 질문씩 묻고, `PRD.md` 승인 전까지 코드 수정을 잠급니다 |
| **수업 · 평가** | 학생별 진행 상황·도구 권한·AI 사용 과정을 보기 어렵습니다 | **AI 리터러시**에서 수업 배포, 실시간 보기·힌트, 제출 검토를 한곳에서 다룹니다 |
| **모델 · 확장** | 특정 서비스나 고정된 화면에 묶이기 쉽습니다 | `moran.school` 모델과 API 키(BYOK)를 함께 쓰고, Cordis 플러그인으로 확장합니다 |

## 핵심 기능

<table>
  <tr>
    <td width="50%" valign="top">
      <p align="center"><img src="packages/moran/world/src/client/assets/square.webp" alt="모란월드 분수 광장" height="190" /></p>
      <strong>모란월드 (MoRan World)</strong><br />
      다섯 개 구역으로 확장된 마을을 탐험하며 고양이 모모와 나란히 실습합니다. 7장 34걸음을 따라 한 가지 웹앱을 끝까지 발전시키세요.
    </td>
    <td width="50%" valign="top">
      <p align="center"><img src="packages/moran/world-greenhouse/src/client/assets/greenhouse.webp" alt="식물 온실 플러그인 건물" height="190" /></p>
      <strong>모든 것이 플러그인 (Cordis Architecture)</strong><br />
      식물 온실 같은 마을 건물부터 모델 선택기·인터뷰·수업 허브까지 모두 독립 플러그인입니다. 플러그인 화면에서 켜고 끄며 확장할 수 있습니다.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <p align="center"><img src="packages/moran/world/src/client/assets/room-workbench.webp" alt="작업 공방" width="100%" /></p>
      <strong>설계 인터뷰 (Interview → PRD.md)</strong><br />
      한 번에 한 질문씩 규칙과 예외를 끌어내고, 승인 전 코드 수정을 잠근 채 <code>PRD.md</code>를 함께 검토한 뒤 선택한 범위만 구현합니다.
    </td>
    <td width="50%" valign="top">
      <p align="center"><img src="packages/moran/world/src/client/assets/room-library.webp" alt="대화 서재" width="100%" /></p>
      <strong>AI 리터러시 교실 (Classroom)</strong><br />
      YAML·Markdown·HTML 수업 묶음을 제작·점검해 반에 배포합니다. 선생님은 실시간으로 힌트를 보내고, 학생은 잠긴 수업 대화에서 활동과 제출을 마칩니다.
    </td>
  </tr>
</table>

**플랫폼 기본 역량**

- **유연한 모델 연결**: `moran.school` 5단계 모델(`Ultrafast` · `SuperFast` · `Basic` · `Deep` · `SuperDeep`, 연수 코드 지원)을 기본으로 제공하며, 로그인 없이도 OpenAI·Anthropic·커스텀 OpenAI 호환 API 키(BYOK)를 연결해 바로 사용할 수 있습니다.
- **권한 모드와 교실 잠금**: 대화마다 `읽기 전용` · `작업 폴더 쓰기` · `전체 권한`(기본)을 선택할 수 있으며, 선생님이 고정한 수업 대화는 프리셋·모델·도구 상한이 잠겨 `선생님이 정했어요`로 표시됩니다.
- **한국어 기본 화면과 대화 기록 보관**: 65개 네임스페이스 한국어 UI(9개 언어 지원)를 기본으로 제공하며, 대화와 하위 대화·첨부 파일을 ZIP(`morancode-session-<id>.zip`) 또는 Markdown으로 내려받을 수 있습니다.

## 모란월드: 7장 34걸음 바이브코딩 여정

앱에서 **모란월드 모드**를 열고 분수 광장의 고양이 **모모**에게 말을 걸어 보세요. 하나의 앱인 ‘**우리 학교 생물도감**’을 처음부터 끝까지 고쳐 가며 바이브코딩의 핵심 흐름을 자연스럽게 익힙니다.

**첫 5분 체험 (1장 · 첫 관찰 카드)**

1. **AI에게 부탁하기** — “우리 학교에서 만난 생물의 사진과 이름을 보여 주는 관찰 카드 한 장을 만들어 줘.”
2. **직접 열어 보기** — 다른 사진을 고르고 카드에 그 생물의 이름이 함께 바뀌어 표시되는지 확인하세요.
3. **기능 하나 더하기** — “사진과 이름은 그대로 두고 관찰 장소를 고르는 칸을 추가해 줘.”
4. **다시 확인하기** — 사진과 이름이 그대로 남고 선택한 장소도 카드에 표시되면 전시관에 걸어 보세요.

| 장 | 마을 장소 | 걸음 | 다루는 흐름과 산출물 |
| --- | --- | --- | --- |
| **1장 · 첫 관찰 카드** | 작업 공방 | 01–04 (4걸음) | 사진·이름·장소 관찰 카드 첫 제작 및 전시 |
| **2장 · 분류하고 찾아보기** | 식물 온실 | 05–08 (4걸음) | 목록 확장, 분류 필터 오류 발견 및 수정 검증 |
| **3장 · 버전 남기기** | 대화 서재 | 09–13 (5걸음) | GitHub 코드 보관, 메모 추가 전후 버전 비교 |
| **4장 · 학생에게 공유하기** | 전시관 | 14–17 (4걸음) | Vercel 웹 배포 및 두 기기 기록 비교 |
| **5장 · 만들기 전에 충분히 질문하기** | 분수 광장 | 18–23 (6걸음) | `@morancode/interview` 문답, `PRD.md` 초안 검토 및 명시적 승인 |
| **6장 · 모둠 기록 모으기** | 물가 장터 | 24–29 (6걸음) | Supabase 공동 도감, 교사 승인 후 학급 공개 권한 검증 |
| **7장 · 학교 생태 지도** | 호수 정자 | 30–34 (5걸음) | 장소·계절 탐색 지도, 관찰 건수 vs 종 수 구분, 학급 탐구 질문 완성 |

<details>
<summary>다섯 구역 확장 마을 미리보기 (분수 광장 · 노을 들판 · 등대 포구 · 별빛 숲 · 벚꽃 온천섬)</summary>

<br />

<table>
  <tr>
    <td width="50%" align="center">
      <img src="packages/moran/world/src/client/assets/west.webp" alt="노을 들판" width="100%" /><br />
      <strong>노을 들판</strong>
    </td>
    <td width="50%" align="center">
      <img src="packages/moran/world/src/client/assets/east.webp" alt="등대 포구" width="100%" /><br />
      <strong>등대 포구</strong>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="packages/moran/world/src/client/assets/north.webp" alt="별빛 숲" width="100%" /><br />
      <strong>별빛 숲</strong>
    </td>
    <td width="50%" align="center">
      <img src="packages/moran/world/src/client/assets/island.webp" alt="벚꽃 온천섬" width="100%" /><br />
      <strong>벚꽃 온천섬</strong>
    </td>
  </tr>
</table>

</details>

## 만들기 전에 질문하는 인터뷰

기본 활성화 플러그인인 `@morancode/interview`는 코드를 먼저 고치는 대신 질문을 통해 의도와 예외 조건을 `PRD.md`로 정리합니다.

```mermaid
flowchart LR
  A["목표 시작 (/interview)"] --> B["한 번에 한 질문 문답"]
  B --> C["PRD.md 초안 작성"]
  C --> D["사용자 검토 · 명시적 승인"]
  D --> E["선택한 범위만 구현"]
```

- **승인 전 코드 수정 잠금**: 인터뷰·초안 작성·검토 단계에서는 `read`, `glob`, `grep`, `interview_record`, `interview_write_prd`만 허용해 소스 파일을 임의로 바꾸지 못하게 막습니다.
- **결정 출처 3분류**: 기록되는 모든 항목을 `사용자 결정`, `기본 안전 제약`, `AI 제안`으로 정직하게 구분해 내가 답한 내용이 어떤 요구사항(`R#`)과 완료 기준(`C#`)이 되었는지 추적합니다.
- **일반 프로젝트에서도 즉시 사용**: 생물도감 튜토리얼 밖에서도 일반 작업 폴더에서 **인터뷰 시작** 또는 `/interview <만들고 싶은 기능>`으로 바로 시작할 수 있습니다. 자세한 설계는 [docs/design/interview/README.md](docs/design/interview/README.md)를 확인하세요.

## 교실에서 쓰는 AI 리터러시

**AI 리터러시** 탭은 선생님이 수업 파일 묶음을 설계·배포하고, 학생이 안전한 가드레일 안에서 AI와 함께 활동한 과정을 돌아보도록 돕습니다.

| 구분 | 선생님 허브 | 학생 허브 |
| --- | --- | --- |
| **준비 · 배포** | YAML·Markdown·HTML 수업 플러그인 제작, `check_lesson` · 학생으로 시험 점검, 반 배포 및 수업 코드 발급 | 받은 수업 확인 또는 수업 코드 등록, 버전이 고정된 잠긴 수업 대화 시작 |
| **진행 · 상호작용** | 실시간 진행 현황 보기, 도움 요청·반복 정답 요구·장시간 멈춤 알림 확인, 개별 힌트·AI 잠시 멈춤·도구 허용 제어 | `d1 살펴보기 · d2 만들기 · d3 맡기기 · d4 바꾸기` 영역의 9종 활동 카드로 예측·검증·위임·규칙 변경 수행 |
| **검토 · 성장** | 학생이 보낸 요청·이정표·제출물을 검토하고 피드백 작성 및 수업 고쳐 쓰기 | 제출 내역과 선생님 피드백을 확인하며 자신의 AI 활용 습관과 성장 지도 점검 |

반 연동은 두 가지 제공자로 유연하게 운영됩니다. `moran.school` 계정으로 실제 학급에 배포하고 제출을 받는 `@morancode/literacy-moran-school`과, 서버 없이 한 컴퓨터에서 선생님 → 학생 흐름을 바로 돌리는 `@morancode/literacy-local`을 지원합니다.

<details>
<summary>선언형 수업 플러그인 폴더 구조 보기</summary>

<br />

```text
AI-답-믿어도-될까/
├─ lesson.yml          # 수업 이름 · 학년 · 교과 · 차시 · 영역 · 버전 · 만든이 · 틀
├─ AGENTS.md           # AI 지침 (번호 목록 한 줄이 지침 하나)
├─ stages.yml          # 생각 단계 이름과 순서
├─ activities/
│  └─ NN-이름.md       # 머리말 + "## 안내"(학생 카드) + "## AI에게"(모델 지침)
├─ scope.yml           # 권한 상한 · 허용 도구 · 모델 · 답 바로 주지 않기 · 교사 보기 범위 · 알림
├─ rubric.md           # 평가 기준 표
├─ tests.yml           # 자동 점검용 시험 문장 (선택)
├─ 자료/               # 교과서 PDF · 활동지
└─ 도구/*.html         # 계산기 같은 수업용 HTML 도구
```

</details>

## 아키텍처와 패키지 구성

MoRanCode는 Cordis 플러그인 런타임 위에 12개의 MoRanCode 패키지(`packages/moran/*`)를 얹어 기능별 경계를 깔끔하게 나눕니다.

```mermaid
flowchart LR
  Shell["Desktop Shell (Electron · shell · brand · theme · ko)"]
  subgraph Exp["Experience Plugins"]
    direction TB
    World["@morancode/world · world-greenhouse"]
    Interview["@morancode/interview"]
    Literacy["@morancode/literacy (moran-school · local)"]
  end
  Models["Model & Account Layer (models · picker · BYOK)"]
  Runtime["Cordis Plugin Runtime (DeepSeek Harness Fork)"]

  Shell --> Exp
  Exp --> Models
  Models --> Runtime
```

| 패키지 | 역할 |
| --- | --- |
| `@morancode/world` | 모란월드(5개 구역 마을 탐험, 작업 공방·대화 서재·전시관, 7장 34걸음 바이브코딩 튜토리얼) |
| `@morancode/world-greenhouse` | 플러그인 화면에서 켜고 끌 수 있는 마을 건물(식물 온실) |
| `@morancode/interview` | 한 번에 한 질문씩 문답하고 승인 전 코드 수정을 잠그며 `PRD.md`를 합의해 구현으로 넘기는 설계 인터뷰 플러그인(기본 활성화) |
| `@morancode/literacy` | AI 리터러시 탭(YAML·Markdown·HTML 수업 파일 묶음, 수업 제작 스튜디오, 학생으로 시험, 실시간 보기·힌트·제출 검토) |
| `@morancode/literacy-moran-school` | `moran.school` 반 배포·수업 코드·중계·제출 연동 제공자 |
| `@morancode/literacy-local` | 서버 없이 한 컴퓨터에서 선생님 → 학생 흐름을 돌리는 로컬 제공자 |
| `@morancode/desktop-models` | MoRan 게이트웨이 모델(`ultrafast`·`superfast`·`basic`·`deep`·`superdeep`), 계정 서비스(`moranAccount`), 앱 레이어(`moran.patch.yml`) |
| `@morancode/desktop-model-picker` | 입력창 모델 선택기(단계 색·하프톤 구, BYOK 프로바이더 묶음, 교사 모델 잠금 표시) |
| `@morancode/desktop-ko` | 한국어 UI 사전(65개 네임스페이스) 및 교사 맞춤 인사 |
| `@morancode/desktop-shell` | 데스크톱 셸·사이드바·계정 전환·재인증·앱 버전 표시 |
| `@morancode/desktop-brand` | MoRanCode 브랜드 자산, 부팅 로고, 내장 `morancode-doc` 스킬, 플러그인 설치 상한 |
| `@morancode/desktop-theme` | 밝은/어두운 화면 팔레트(로즈 `#b7465a` / `#eb7d94`), 타이포그래피(KoPub · Fredoka) |

## 빠른 시작

> **안내** — 실행하려면 **Node.js 24.9 이상**과 **pnpm**이 필요합니다. 실험적 개발자 프리뷰이므로 실행 전에 [안전 안내](SAFETY.md)를 꼭 읽어 주세요.

```sh
git clone https://github.com/mulkib0/morancode.git
cd morancode
pnpm install
make dev-desktop   # 전체 빌드 후 데스크톱 앱 실행
```

| 명령 | 설명 |
| --- | --- |
| `make dev-desktop` | 저장소를 빌드한 뒤 데스크톱 앱을 실행합니다 |
| `make desktop` | 이미 빌드된 데스크톱 앱을 바로 실행합니다 |
| `make dev-web` | 웹 UI를 빌드·서빙하고 수정 시 자동으로 다시 빌드합니다 |
| `make build` | 전체 워크스페이스를 빌드합니다 |
| `make help` | 사용 가능한 Web · Desktop 명령 전체를 보여 줍니다 |

<details>
<summary>설치 파일 패키징 · morancode CLI · 데이터 폴더 안내</summary>

<br />

- **플랫폼별 설치 파일 패키징**: `pnpm run package:desktop:mac:arm64`, `pnpm run package:desktop:mac:x64`, `pnpm run package:desktop:win:x64` 스크립트로 OS별 설치 파일을 만듭니다.
- **`morancode` CLI (플러그인 관리 전용)**: 앱 메뉴에서 설치한 `morancode` 명령은 `morancode plugin list`, `morancode plugin add <name>`, `morancode plugin remove <name>`, `morancode plugin update [name]`을 제공합니다. 추가·삭제·업데이트 전에는 앱을 완전히 종료해 주세요.
- **데이터 및 기본 작업 폴더**: 앱 데이터는 계정별 `~/.moran/accounts/<key>/desktop`(미로그인 시 `~/.moran/local/desktop`)에 저장되며, 폴더를 고르지 않고 시작한 새 작업은 `<문서>/MoRanCode/my-workspace`를 기본으로 사용합니다.

</details>

## 개발과 문서

| 문서 | 내용 |
| --- | --- |
| [AGENTS.md](AGENTS.md) | 저장소 규칙, 앱 버전 규칙, 전체 검증 명령 목록 |
| [CONTRIBUTING.md](CONTRIBUTING.md) | 기여 절차와 PR 가이드 |
| [apps/desktop/README.md](apps/desktop/README.md) | Electron 데스크톱 앱 구조와 패키징 상세 |
| [SAFETY.md](SAFETY.md) | 권한·샌드박스 한계와 안전한 실행 권고 |
| [docs/design/interview/README.md](docs/design/interview/README.md) | 7장 34걸음 인터뷰 개편 설계안과 공동 도감 PRD 예시 |
| [packages/moran/literacy/README.md](packages/moran/literacy/README.md) | AI 리터러시 수업 형식·런타임·반 서비스 명세 |

## 원본과 라이선스

MoRanCode는 DeepSeek AI의 오픈소스 에이전트 하네스 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)를 포크하여 교육용 워크스페이스와 모란월드·설계 인터뷰·AI 리터러시 패키지를 더한 프로젝트입니다. 기반 런타임은 [Cordis](https://github.com/cordiverse/cordis) 기반의 ‘모든 것이 플러그인’ 구조이며, 2026-12-08부터 원본 변경을 따라 받지 않고 독자적으로 운영합니다.

이 저장소는 [MIT](LICENSE) 라이선스로 배포됩니다. 서드파티 의존성과 라이선스는 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)에서 확인할 수 있습니다.

---

<div align="center">
  <p><sub>Built with MoRanCode · <a href="https://www.moran.school">moran.school</a></sub></p>
</div>
