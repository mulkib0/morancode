# MoRanCode Microsoft Store 제출 및 릴리스 안내 (조합 A)

> 작성일: 2026-12-30 | 대상 버전: `1.0.151` (`R0151`) | 방식: 웹 직접 다운로드(`dl.moran.school`) 유지 + Microsoft Store `EXE 또는 MSI 앱`

## 1. 조합 A 요약 및 현재 상태

조합 A는 기존 `dl.moran.school`의 서명된 NSIS `.exe` 직접 다운로드를 유지하면서, 동일한 서명 `.exe`의 버전별 고정 URL을 Microsoft Partner Center의 **EXE 또는 MSI 앱** 상품으로 등록하는 구조입니다.

- 웹 설치본과 Store 설치본이 동일한 설치 경로(`%LOCALAPPDATA%\Programs\MoRanCode`), 동일한 제거 GUID(`2b6766ee-0be5-5ba6-adfc-11590754a2cb`), 동일한 `userData`(`%APPDATA%\morancode`), 동일한 `~/.moran`, 동일한 `morancode://` 스킴을 공유하므로 중복 설치나 데이터 분리가 없습니다.

- Store 경유 설치는 SmartScreen 경고가 뜨지 않으며, `perMachine: false` · `allowElevation: false` 설정으로 UAC 권한 상승 창도 뜨지 않습니다.

- 첫 제출 대상(`v1.0.151` / `R0151`)에 반영된 기술 보완 내역은 다음과 같습니다.

1. [runtime-file-policy.ts](../apps/desktop/scripts/runtime-file-policy.ts): Windows 런타임에서 다른 OS용 `@deepseek-ai/libreoffice-kit/frame-forwarding/prebuilds/*` 파일(macOS `darwin-arm64`·`darwin-x64` `.node` 등)을 제외해 `win-unpacked` PE 검사 시 `UnknownError` 0건을 목표로 정리했습니다.

2. [uninstall.nsh](../apps/desktop/installer/uninstall.nsh): 제거 시 업데이트(`/KEEP_APP_DATA`, `${isUpdated}`)가 아닌 경우에만, `HKCU\Software\Classes\morancode\shell\open\command`가 현재 제거 중인 `$INSTDIR\${APP_EXECUTABLE_FILENAME}`(또는 이전 `<=1.0.150` `MoRanCode Desktop.exe`)를 가리킬 때 `HKCU\Software\Classes\morancode` 키를 삭제합니다. 또한 이전 `<=1.0.150` 사용자 데이터(`%APPDATA%\MoRanCode Desktop`, `%APPDATA%\morancode-desktop`, `%LOCALAPPDATA%\morancode-desktop-updater`)도 함께 정리합니다. [moran-windows-install-smoke.yml](../.github/workflows/moran-windows-install-smoke.yml)에서 프로토콜 키 정리 여부를 자동 검증합니다.

3. [electron-builder-config.mjs](../apps/desktop/scripts/electron-builder-config.mjs): `installerLanguages`를 `['en_US', 'ko_KR']`로 확장해 영문 Windows 심사 VM 및 비한국어 OS에서는 영어 fallback을, 한국어 Windows에서는 한국어 UI를 사용합니다. (`displayLanguageSelector`는 꺼 두어 언어 선택 팝업은 뜨지 않습니다.)

4. [path.nsh](../apps/desktop/installer/path.nsh) · [installer.nsh](../apps/desktop/scripts/installer.nsh): 제품 이름·실행 파일·설치 파일명·`userData` 폴더명을 `MoRanCode` / `morancode`로 통일하면서도, 기존 `<=1.0.150` Windows 설치본(`MoRanCode Desktop.exe`)의 제자리 업데이트 사전 검증·실행 중 프로세스 확인·이전 바로가기 정리를 호환합니다.

> 참고: `window-frame.dll` 헤더 문구(`restart-banner.h`, `restart-status.h`, `extract-report.h`)가 `MoRanCode`로 변경되었으므로 `v1.0.151` 서명 빌드 시 `window-frame.dll`이 다시 빌드되어 서명 캐시 기준 약 1회 추가 서명이 발생합니다. (`uninstall-data.h`는 수정하지 않았습니다.)

## 2. Partner Center 초기 상품 생성 체크리스트

현재 상태는 Partner Center 개발자 계정 등록 완료(이름 예약·상품 생성 전)입니다.

1. Partner Center에서 **Apps and games → + New product → EXE or MSI app (`EXE 또는 MSI 앱`)**을 선택합니다.

2. **주의**: 상품 유형(`EXE 또는 MSI 앱` ↔ `MSIX 또는 PWA 앱`)과 개발자 계정 유형(개인 ↔ 법인)은 생성 후 전환할 수 없습니다. 또한 Store 안에 EXE와 MSIX를 중복 등록할 수 없습니다.

3. 앱 이름 예약 입력값은 `MoRanCode`입니다. (다른 이름과 충돌하거나 브랜드 표기를 맞출 경우 예약 전에 확정합니다.)

4. **게시자 표시 이름 및 인증서 정합성**: 현재 SSL.com IV 코드 서명 인증서 주체는 `CN=TAEYOUNG KIM, O=TAEYOUNG KIM, L=Daejeon, C=KR`이며, 설치기 ARP(`HKCU\...\Uninstall\2b6766ee-0be5-5ba6-adfc-11590754a2cb`)의 `Publisher`는 `MoRan`입니다. Partner Center 계정의 표시 이름/법적 이름과 심사 메모(`Notes for certification`)에 `MoRanCode is published by MoRan (individual developer: TAEYOUNG KIM)` 관계를 함께 밝혀 두면 확인 혼선을 줄일 수 있습니다.

5. EXE/MSI 상품에는 현재 Partner Center 사용자 역할/권한 세분화가 적용되지 않으므로 계정 접근 권한을 최소화해 관리합니다.

## 3. Packages 탭 입력값 (`v1.0.151` 기준)

`v1.0.151` 서명 빌드 및 R2 업로드가 끝난 뒤 Partner Center **Packages** 페이지에 아래 값을 입력합니다.

| 필드 | 입력값 | 비고 |
| --- | --- | --- |
| Package URL | `https://dl.moran.school/releases/desktop/v1.0.151/morancode-1.0.151-win-x64.exe` | 버전별 불변 HTTPS 직접 링크 필수 (`/latest/` 사용 불가) |
| Architecture | `x64` | 현재 Windows 배포 아키텍처 |
| App type | `EXE` | NSIS 오프라인 독립 설치기 |
| Installer parameters | `/S` | 반드시 대문자 `/S` (무UI 조용한 설치 필수, 정책 10.2.9) |
| Languages | `ko-KR`, `en-US` | 설치기·제거기 및 Store 리스팅 지원 언어와 일치 |
| Installer handling (권장) | `0` → Installation successful | 실패 종료 코드는 `2`로 반환 ([installer.nsh](../apps/desktop/scripts/installer.nsh)) |

- **불변성 의무**: 제출한 URL의 바이너리는 제출 후 절대 교체하지 않습니다. 새 버전을 낼 때는 항상 새 버전 URL(`v1.0.152/...`)로 **Update submission**을 생성합니다.

- **Package Validation 사전 검증**: 입력 후 Partner Center의 Package Validation을 실행해 통과를 확인합니다. 같은 패키지로 재검증을 돌리려면 바이너리 또는 설치 매개변수를 변경해야 합니다.

- **자체 업데이트 안내**: Win32 EXE 앱은 Microsoft Store가 백그라운드 자동 업데이트를 대신 푸시하지 않으며, 앱에 내장된 `resources/app-update.yml`(`https://dl.moran.school/releases/desktop/feeds/win-x64/`)을 통해 자체 업데이트합니다. 단, 정책 10.2.9에 따라 새 버전을 낼 때마다 Partner Center URL도 함께 갱신합니다.

## 4. Store Listings 복사-붙여넣기 초안 (`ko-KR` / `en-US`)

### 4.1 한국어 (`ko-KR`)

- **Product name**: `MoRanCode`

- **Short description** (1,000자 이내): `교사와 학생을 위한 AI 코딩·수업 워크스페이스. 대화형 AI 에이전트, 로컬 파일·문서(HWP/Office) 도구, AI 리터러시 수업과 모란월드를 한곳에서 제공합니다.`

- **Description** (10,000자 이내):

```text
MoRanCode는 교사와 학생이 AI와 함께 프로젝트를 설계·구현하고 AI 리터러시 수업을 진행할 수 있는 데스크톱 워크스페이스입니다.

주요 기능:
• 대화형 AI 작업 공간: 프로젝트 폴더를 열고 질문·설계 인터뷰(/interview)·코드 작성·문서 편집을 한 흐름으로 진행합니다.
• 로컬 문서·파일 도구: PDF, Office 문서, 한글 문서(HWP/HWPX) 편집·생성·미리보기와 터미널 도구를 사용자 승인 아래 안전하게 실행합니다.
• AI 리터러시 수업 & 모란월드: 교사는 수업을 제작·배포하고 학생의 진행 과정을 실시간으로 확인하며, 학생은 활동 카드와 바이브코딩 튜토리얼로 첫 웹앱을 완성할 수 있습니다.
• 유연한 시작 방식: moran.school 교사/학생 계정 로그인, 연수 코드(30일 체험), 또는 본인 API 키로 바로 시작하기를 지원합니다.
• 투명한 로컬 저장 및 자체 업데이트: 대화·작업 데이터는 사용자 PC에 저장되며, 서명된 업데이트 피드로 안전하게 최신 버전을 유지합니다.

참고: 앱은 설치 시 추가 드라이버나 NT 서비스를 설치하지 않으며, 현재 사용자 계정(%LOCALAPPDATA%\Programs\MoRanCode)에 관리자 권한 상승 없이 설치됩니다.
```

- **What's new in this version (`R0151`)** (1,500자 이내):

```text
R0151 (1.0.151)
- 앱 제품 이름·실행 파일·설치 파일명·데이터 폴더를 MoRanCode로 통일하고 기존 Windows 설치본 업데이트 호환을 보완했습니다.
- Windows 설치기·제거기에 영어와 한국어 UI를 함께 제공합니다.
- 앱 제거 시 현재 설치본이 등록한 morancode:// 프로토콜 레지스트리 키를 깔끔하게 정리합니다.
- Windows 패키지에서 불필요한 다른 OS용 네이티브 바이너리를 제외했습니다.
```

- **App features** (항목당 200자 이내, 최대 20개):
  - `대화형 AI 에이전트와 프로젝트 폴더 기반 코드·문서 작업 지원`
  - `설계 인터뷰(/interview) 및 에이전트 팀 협업(/swarm) 워크플로우`
  - `로컬 한글(HWP/HWPX)·PDF·Office 문서 편집 및 미리보기`
  - `AI 리터러시 수업 제작·실시간 확인 및 모란월드 바이브코딩 튜토리얼`
  - `moran.school 계정 로그인, 연수 코드, 개인 API 키 시작 모드 지원`
  - `사용자 단위 무권한 상승(per-user) 설치 및 깔끔한 제거`

- **Search terms**: `MoRanCode`, `AI 코딩`, `AI 교육`, `코딩 교육`, `에이전트`, `HWP`, `워크스페이스`

### 4.2 English (`en-US`)

- **Product name**: `MoRanCode`

- **Short description** (max 1,000 chars): `AI coding and classroom workspace for teachers and students, combining conversational AI agents, local document tools (Office/HWP), and guided AI literacy lessons.`

- **Description** (max 10,000 chars):

```text
MoRanCode is a desktop workspace where teachers and students design and build projects with AI agents and run structured AI literacy lessons.

Key features:
• Conversational AI Workspace: Open a project folder to run guided design interviews (/interview), coding tasks, and document edits in one place.
• Local File & Document Tools: Create, convert, and preview Office documents, PDFs, and Korean HWP/HWPX documents alongside terminal workflows under explicit user approval.
• AI Literacy Lessons & MoRan World: Teachers author and distribute classroom activities with live progress visibility; students learn through guided activity cards and a vibe-coding web app tutorial.
• Flexible Onboarding: Sign in with a moran.school teacher/student account, redeem a 30-day training code, or start directly with your own API key.
• Per-User Install & Self-Update: Installs under the current user (%LOCALAPPDATA%\Programs\MoRanCode) with no UAC elevation, no kernel drivers, and no NT services. Signed in-app updates are served from dl.moran.school.
```

- **What's new in this version (`R0151`)** (max 1,500 chars):

```text
R0151 (1.0.151)
- Unified the app product name, executable, installer name, and userData directory as MoRanCode / morancode with Windows in-place upgrade compatibility for <=1.0.150.
- Added bilingual English and Korean Windows installer and uninstaller UI.
- Cleaned up the morancode:// protocol registry key on uninstall when owned by the uninstalled build.
- Excluded non-Windows native frame-forwarding prebuilds from the Windows runtime package.
```

- **App features** (max 200 chars each):
  - `Conversational AI agent workspace tied to local project folders`
  - `Guided design interviews (/interview) and team collaboration (/swarm)`
  - `Local HWP/HWPX, PDF, and Office document editing and preview`
  - `Classroom AI literacy lessons and MoRan World vibe-coding tutorial`
  - `Sign in with moran.school, training code, or your own API key`
  - `Per-user installation without UAC elevation and clean uninstall`

- **Search terms**: `MoRanCode`, `AI coding`, `AI education`, `coding workspace`, `developer tools`, `HWP`, `desktop agent`

### 4.3 에셋 규격 체크리스트

| 에셋 | 필수 여부 | 권장 준비 내용 |
| --- | --- | --- |
| 1:1 Box art (Store logo) | 필수 | PNG 1:1 정사각형(`1080×1080` 또는 `300×300`) — [icon-windows.png](../apps/desktop/resources/icon-windows.png) (1024×1024)에서 생성 |
| 2:3 Poster art | 권장 | 스토어 카드용 세로형 PNG(`720×1080` 또는 `1440×2160`, 로고·제품명 가독성 확보) |
| Screenshots | 필수 1장 / 권장 4장+ (최대 10장) | 데스크톱 PNG `1366×768` 이상(예: `1440×900`, 파일당 50 MB 이하) — ① 홈 작업 공간 ② 설계 인터뷰 ③ PRD 검토 ④ PRD 승인 모달 ⑤ 모란월드/튜토리얼 |
| Applicable license terms | 필수 | `MIT License` |

## 5. 정책 필수 항목 준비

### 5.1 Privacy Policy URL (Policy 10.5.1 — 필수)

Win32 EXE 앱은 개인정보 수집 여부와 무관하게 **공개 HTTPS Privacy Policy URL**이 필수입니다.

- 제출용 URL: `https://www.moran.school/privacy` — 2026-12-30 기준 로그인 없이 `HTTP 200` 공개 응답 확인 완료("MoRan 개인정보 처리 안내 · 시행일 2026-12-04").

- 참고 확인 항목: 수집하는 계정·세션 정보(`moran.school` 로그인 시), 로컬 저장 데이터(`~/.moran`, `%APPDATA%\morancode`), 사용자 선택 API 키·외부 LLM 호출 고지, 문의 이메일, 개정 일자.

### 5.2 Properties 및 Age Ratings (Policy 11.11.1)

- **Category**: `Developer tools` (주 카테고리) / 보조 후보: `Education` 또는 `Productivity`

- **IARC 연령 등급 설문**: 폭력·도박·성적 콘텐츠 없음으로 응답하되, AI 채팅·사용자 간 수업 공유/네트워크 통신·외부 웹 접근 가능 여부 질문은 실제 기능 기준으로 정확히 답변합니다.

### 5.3 Notes for Certification 초안 (Policy 10.3.1 · 10.2.2 · 10.2.4)

제출 시 Partner Center의 **Notes for certification** 입력란에 아래 영문 템플릿의 `<...>` 항목을 채워 붙여 넣습니다. (테스트용 연수 코드나 데모 계정이 준비되지 않은 경우에도 `"API 키로 시작"` 경로를 먼저 안내할 수 있지만, 정책 10.3.1 심사 통과 확률을 높이려면 작동하는 테스트용 연수 코드 또는 데모 계정 1개를 함께 기재하는 것을 권장합니다.)

```text
Publisher & Signing Identity:
MoRanCode is published by MoRan (https://www.moran.school) and digitally signed with an SSL.com Individual Validation (IV) code signing certificate issued to "TAEYOUNG KIM" (O=TAEYOUNG KIM, L=Daejeon, C=KR).

Installation & Uninstall:
- Offline standalone NSIS installer (perMachine=false, allowElevation=false). No UAC prompt is required.
- Silent install parameter: /S (uppercase). Exit code 0 indicates success; exit code 2 indicates a preflight or running-app rejection.
- Installs to %LOCALAPPDATA%\Programs\MoRanCode and registers under HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\2b6766ee-0be5-5ba6-adfc-11590754a2cb.
- Silent uninstall removes the application directory, shortcuts, Electron userData/updater cache, and the HKCU\Software\Classes\morancode protocol key when owned by this installation. User project folders and ~/.moran are preserved intentionally (documented in docs/user/guide/desktop-uninstall-cleanup.md).

How to Sign In & Test (Policy 10.3.1):
1. On first launch, the Welcome window offers three options:
   - Device sign-in (moran.school account)
   - Start with a training code ("연수 코드로 시작")
   - Start with an API key ("API 키로 시작" — opens the workspace immediately without requiring an account)
2. Test credential / training code (if provided):
   - Training code: <INSERT_VALID_30DAY_TEST_TRAINING_CODE_OR_REMOVE>
   - Demo account (if applicable): <INSERT_DEMO_ACCOUNT_AND_INSTRUCTIONS_OR_REMOVE>
3. To inspect the workspace without signing in, click "API 키로 시작" (Start with API key) in the Welcome window. No account is required to launch the main workspace. Model requests require either a signed-in test account/training code or a user-supplied API key configured under Settings > Models.

Capabilities, Dynamic Code & System Dependencies (Policies 10.2.2, 10.2.4):
- All application binaries and bundled runtimes (Node, Python, LibreOffice Kit, ripgrep, rhwp) are included in the offline installer and signed.
- Local shell commands, file edits, document tools, and optional plugin management are core features of this AI coding/classroom workspace and run only under the user's standard account with explicit user interaction/configuration.
- No non-Microsoft kernel drivers or NT services are installed or required.
- In-app self-updates are served over HTTPS from https://dl.moran.school/releases/desktop/feeds/win-x64/ and pinned to the signing certificate publisher (CN, O, C). Each new release URL will also be updated in Partner Center.

App Version Display:
Internal installer/file version is 1.0.151. The in-app UI displays the build change number as R0151.
```

## 6. `v1.0.151` 첫 출시 및 이후 반복 릴리스 운영 절차

1. 변경사항 커밋·PR 병합 후 `main`에서 `MORAN_APP_VERSION=1.0.151` (`R0151`)을 확인합니다.

2. 서명 빌드 실행(유료·횟수 제한, 사용자 승인 후 실행): `pnpm run sign:win` (`signing_limit=20`, 기존 서명 캐시 적중 시 약 4회 서명 소모).

3. Actions 요약(17단계)에서 다음을 확인합니다.
   - 설치기 `morancode-1.0.151-win-x64.exe` 서명 `Valid` 및 타임스탬프 존재.
   - 앱 안 PE `Valid 아님 = 0` (`darwin-*` `frame-forwarding.node` 2건이 사라졌는지 확인).
   - `resources/app-update.yml` 포함, 피드 `https://dl.moran.school/releases/desktop/feeds/win-x64/`, `publisherName` 고정 확인.

4. 다른 러너에서 설치 스모크 실행: `gh workflow run moran-windows-install-smoke.yml --repo mulkib0/morancode -f run_id=<실행ID>`로 8단계 전부 통과 및 `protocolKeyRemoved=true`를 확인합니다.

5. R2 업로드 및 피드 파일 생성: [moran-update-feed-file.mjs](../apps/desktop/scripts/moran-update-feed-file.mjs)로 `.blockmap`과 `stable.yml`·`nightly.yml`을 생성한 뒤, `설치기(.exe) → .blockmap → .sig → SHA256SUMS → latest/ → feeds/win-x64/*.yml → latest/VERSION` 순서로 업로드합니다. 설치 파일이 **300 MiB(314,572,800 bytes)를 초과**하면 `wrangler r2 object put` 단일 요청 한도를 넘으므로 R2 S3 호환 API(임시 자격 증명, 멀티파트 업로드)를 사용합니다.

6. Partner Center 제출: `https://dl.moran.school/releases/desktop/v1.0.151/morancode-1.0.151-win-x64.exe`를 등록하고 **Package Validation** 통과 확인 후 **Submit**합니다. (심사는 통상 최대 3영업일 소요.)

7. 웹 다운로드 페이지(`mulk.codes/morancode`, 별도 관리) 연동: Store 승인 완료 후 Microsoft Store 배지/설치 버튼을 기본 동작으로 두고, 기존 `dl.moran.school` 직접 다운로드(`.exe`) 링크를 보조 선택지로 유지합니다.

8. 이후 버전(`v1.0.152+`) 출시마다 2~5단계를 마친 뒤 Partner Center에서 **Update submission**을 열어 새 버전별 불변 URL로 갱신합니다. (이전 버전 R2 객체는 Store 보존·롤백 대비를 위해 유지합니다.)

## 7. 참고 공식 문서

- Microsoft Store Policies (v7.20, 10.2.9 / 10.3.1 / 10.5.1 / 11.11.1): https://learn.microsoft.com/en-us/windows/apps/publish/store-policies
- App package requirements for MSI/EXE app: https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/app-package-requirements?pivots=store-installer-exe
- Upload app packages for MSI/EXE app: https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/upload-app-packages
- The app certification process for MSI/EXE app: https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/app-certification-process
- Add and edit Store listing info for MSI/EXE app: https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/add-and-edit-store-listing-info
- App screenshots and images for MSI/EXE app: https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/screenshots-and-images
