/**
 * MoRanCode Desktop 포크가 건너뛰는 upstream 테스트 목록(한곳).
 *
 * 포크 수정이 의도한 변화 때문에 기댓값이 낡은 upstream 테스트만 둔다. upstream 테스트 본문은 고치지 않는다
 * (다음 upstream 태그로 rebase할 때 충돌을 줄이려는 것). 파일 전체가 아니라 테스트 이름으로 건너뛰어 같은 파일의
 * 멀쩡한 테스트는 계속 돈다. `scripts/moran-test-setup.ts`가 루트 `vitest.config.ts`의 setupFiles로 이 목록을 읽는다.
 * 집계 타입 검사(`tsconfig.*.json`)에서 뺄 파일은 없다: 포크 타입을 upstream 테스트와 호환되게 두었다.
 *
 * 항목을 더할 때: 실패 원인이 포크의 의도한 변화인지 먼저 본다. 워커끼리 맞물리지 않은 진짜 문제나 사용자 다른 세션의
 * 수정 때문인 실패는 여기에 넣지 않는다. 다만 사용자 디자인 세션의 입력창 수정이 **다른** upstream 검사를 깨는 것은
 * 오케스트레이터 결정(p3-review)으로 `userInputDesign`에 둔다(그 세션이 직접 고친 테스트는 넣지 않는다).
 * 뺀 기능을 대신 보는 포크 테스트(`moran-*.spec.ts`)를 `MORAN_EXCLUSION_REASONS`에 적는다.
 * @module
 */

/** 건너뛰는 까닭. 값은 설명과 그 동작을 대신 보는 포크 테스트. */
export const MORAN_EXCLUSION_REASONS = {
  updates: {
    why: '업데이트: dl.moran.school 피드가 실린 빌드(Windows 전부, 피드 주소를 준 서명된 macOS)만 electron-updater 흐름을 쓰고 '
      + '그 밖에는 새 버전 알림(moranUpdateNotice). 강제 정책과 download.deepseek.com 피드·정책 원점은 빌드에서 뺌',
    coveredBy: ['apps/desktop/tests/moran-update-notice.spec.ts', 'apps/desktop/tests/moran-auto-update.spec.ts',
      'apps/desktop/tests/moran-update-feed-file.spec.ts',
      'apps/desktop/tests/moran-build-config.spec.ts', 'apps/desktop/tests/moran-main-wiring.spec.ts'],
  },
  menu: {
    why: '앱 메뉴 변경: About 다음에 오픈소스 고지, 업데이트 확인은 피드가 없으면 새 버전 알림, 명령 관리 항목 이름은 morancode',
    coveredBy: ['apps/desktop/tests/moran-main-wiring.spec.ts'],
  },
  accountRpc: {
    why: 'DeepSeek 계정 RPC 끊음: account/watch·Platform 로그인·API 키 온보딩 대신 MoRan 기기 로그인',
    coveredBy: ['apps/desktop/tests/moran-login.spec.ts', 'apps/desktop/tests/moran-account.spec.ts', 'apps/desktop/tests/moran-main-wiring.spec.ts'],
  },
  analytics: {
    why: '제품 분석 끔: track이 아무것도 보내지 않음',
    coveredBy: ['apps/desktop/tests/moran-main-wiring.spec.ts'],
  },
  chromeFill: {
    why: '창 바탕색: 밝은 화면 바탕 #f9fafb → 배치 10번 회색 면 #f3f4f6',
    coveredBy: ['apps/desktop/tests/moran-main-wiring.spec.ts'],
  },
  identity: {
    why: '식별 정보: 제품 이름·appId·스킴·저작권·발행자·산출물 이름·창 제목·앱 경로',
    coveredBy: ['apps/desktop/tests/moran-build-config.spec.ts', 'apps/desktop/tests/moran-build-title.spec.ts'],
  },
  appVersion: {
    why: '앱 버전(1.0.<달라진 기능·수정 개수>)을 dsh 버전에서 떼어 냄',
    coveredBy: ['apps/desktop/tests/moran-build-config.spec.ts'],
  },
  koreanDefault: {
    why: '셸 기본 언어 ko(사전·설치기 ko_KR 추가): 영어를 기대하던 대화상자·복구 창 문구와 언어 목록',
    coveredBy: ['apps/desktop/tests/moran-locale.spec.ts'],
  },
  productName: {
    why: '셸 사전의 제품 이름 치환: DeepSeek Harness/DSH → MoRanCode(Desktop)',
    coveredBy: ['apps/desktop/tests/moran-locale.spec.ts'],
  },
  moranWelcome: {
    why: '환영 창을 MoRan 기기 로그인으로 바꿈(API 키·건너뛰기 없음, 신호등 21,21)',
    coveredBy: ['apps/desktop/tests/moran-login.spec.ts', 'apps/desktop/tests/moran-main-wiring.spec.ts'],
  },
  layout10: {
    why: '배치 10번: 사이드바 기본 폭 284, 닫힘 52, 사이드바를 닫아도 레일 유지, 선택 줄 흰 타일, 레일 위쪽 띠 끌기 표시',
    coveredBy: ['packages/moran/desktop-shell/tests/rail.client.spec.tsx', 'packages/moran/desktop-shell/tests/slot-contract.client.spec.ts'],
  },
  menuLabels: {
    why: 'macOS 메뉴 한국어 이름: 한국어일 때 Edit·Window 메뉴와 오른쪽 클릭 메뉴의 role 항목에 이름을 붙인다(Electron 기본 이름은 영어)',
    coveredBy: ['apps/desktop/tests/moran-menu-labels.spec.ts'],
  },
  defaultWorkspace: {
    why: '기본 작업 폴더 이름: <문서>/deepseek-harness/default-workspace → <문서>/MoRanCode/default-workspace',
    coveredBy: ['packages/api/workspace-controller/tests/moran-default-directory.host.spec.ts'],
  },
  userInputDesign: {
    why: '사용자 디자인 세션의 입력창 수정(입력 카드 안쪽 1px 선, 단축키 keycap 안쪽 선·아래 선): 사용자가 고른 확정 디자인이라 upstream 테두리 규칙(안쪽 선 0.5px 이하)과 다르다',
    coveredBy: [],
  },
  command: {
    why: '터미널 명령 이름 morancode: 앱에 싣는 실행기가 runtime/cli/bin/morancode(.cmd)이고 dsh 실행기는 싣지 않음',
    coveredBy: ['apps/desktop/tests/moran-command.spec.ts'],
  },
  pickerPanel: {
    why: '모델 선택기 41번 판(사용자 확정)은 불투명 바탕 판이다. 공용 MenuSurface는 반투명 재질(70% 채움 + 흐림 40px)을 강제하고 '
      + '덮기를 막으므로 선택기 listbox를 MenuSurface 밖에 둔다. 이 검사 하나가 저장소 전체의 listbox·menu를 보므로 upstream 쪽 감시도 같이 빠진다',
    coveredBy: ['packages/moran/desktop-model-picker/tests/picker.client.spec.tsx'],
  },
} as const satisfies Record<string, { why: string; coveredBy: readonly string[] }>

/** 까닭 이름. */
export type MoranExclusionReason = keyof typeof MORAN_EXCLUSION_REASONS

/** 한 파일에서 같은 까닭으로 건너뛰는 테스트. `names`는 describe 이름을 ` > `로 이은 전체 이름이다(vitest 출력과 같음). */
export interface MoranSkippedTests {
  /** 저장소 루트 기준 테스트 파일 경로. */
  readonly file: string
  readonly reason: MoranExclusionReason
  readonly names: readonly string[]
}

/** 건너뛰는 upstream 테스트. */
export const MORAN_SKIPPED_TESTS: readonly MoranSkippedTests[] = [
  {
    file: 'apps/desktop/tests/background-notice.spec.ts',
    reason: 'productName',
    names: [
      'keeps the window visible until confirmation and remembers acknowledgement across launches',
    ],
  },
  {
    file: 'apps/desktop/tests/desktop-channel-version.spec.ts',
    reason: 'updates',
    names: [
      'embeds stable in a prerelease macOS arm64 package and provider',
      'embeds stable in a prerelease macOS x64 package and provider',
      'accepts a stable prerelease in an unsigned Windows x64 configuration',
    ],
  },
  {
    file: 'apps/desktop/tests/desktop-package-environment.spec.ts',
    reason: 'identity',
    names: [
      'Desktop local packaging configuration > selects macOS local defaults while excluding inherited release settings and retaining build networking',
      'Desktop local packaging configuration > accepts unsigned macOS configuration without Apple or update policy settings while keeping release validation',
    ],
  },
  {
    file: 'apps/desktop/tests/desktop-policy-environment.spec.ts',
    reason: 'updates',
    names: [
      'requires policy outside local macOS builds in {"unsigned":true}',
      'requires policy outside local macOS builds in {"prepareOnly":true}',
      'requires policy outside local macOS builds in {}',
    ],
  },
  {
    file: 'apps/desktop/tests/fatal-recovery.spec.ts',
    reason: 'productName',
    names: [
      'offers exit and restart for a listener conflict without a saved report in en',
      'offers exit and restart for a listener conflict without a saved report in zh-CN',
      'records the en native recovery dialog',
      'records the zh-CN native recovery dialog',
      'names the report file even when the error is short enough to show whole, in en',
      'names the report file even when the error is short enough to show whole, in zh-CN',
    ],
  },
  {
    file: 'apps/desktop/tests/installer-locales.spec.ts',
    reason: 'koreanDefault',
    names: [
      'generates Japanese NSIS strings from the same files that select packaged languages',
      'rejects missing key',
      'rejects extra key',
      'rejects empty text',
      'rejects changed placeholder',
      'rejects missing percent escape',
      'rejects extra format specifier',
      'rejects translated command',
      'rejects duplicate language',
      'rejects invisible character',
      'rejects byte-order mark',
      'rejects invalid compiler token',
      'uses the real electron-builder language identifiers and English fallback',
    ],
  },
  {
    file: 'apps/desktop/tests/installer-packaging.spec.ts',
    reason: 'identity',
    names: [
      'installer preparation preserves application dependencies > rejects a missing production policy before signing on win32',
      'installer preparation preserves application dependencies > rejects a missing production policy before signing on darwin',
      'installer preparation preserves application dependencies > preserves installer metadata and dependency ownership on win32',
      'installer preparation preserves application dependencies > preserves installer metadata and dependency ownership on darwin',
      'installer preparation preserves application dependencies > names unsigned Windows artifacts so they cannot pass for release builds',
    ],
  },
  {
    file: 'apps/desktop/tests/locale.spec.ts',
    reason: 'koreanDefault',
    names: [
      'desktop locale dictionaries > ships baseline and Japanese keys and falls back for unsupported languages',
      'desktop locale dictionaries > resolves es, preserves placeholders, and honors saved preferences',
      'desktop locale dictionaries > resolves fr, preserves placeholders, and honors saved preferences',
      'desktop locale dictionaries > resolves de, preserves placeholders, and honors saved preferences',
      'desktop locale dictionaries > resolves ru, preserves placeholders, and honors saved preferences',
      'desktop locale dictionaries > resolves pt, preserves placeholders, and honors saved preferences',
      'desktop locale dictionaries > resolves every shipped language en without fallback',
      'desktop locale dictionaries > resolves every shipped language zh without fallback',
      'desktop locale dictionaries > resolves every shipped language ja without fallback',
      'desktop locale dictionaries > resolves every shipped language es without fallback',
      'desktop locale dictionaries > resolves every shipped language fr without fallback',
      'desktop locale dictionaries > resolves every shipped language de without fallback',
      'desktop locale dictionaries > resolves every shipped language ru without fallback',
      'desktop locale dictionaries > resolves every shipped language pt without fallback',
      'desktop locale dictionaries > prefers an explicit supported choice, then the first supported system language',
    ],
  },
  {
    file: 'apps/desktop/tests/macos-signature.spec.ts',
    reason: 'updates',
    names: [
      'desktop macOS release signature > isolates unsigned Windows artifacts and omits updater metadata without release credentials',
    ],
  },
  {
    file: 'apps/desktop/tests/macos-signature.spec.ts',
    reason: 'identity',
    names: [
      'desktop macOS release signature > loads release identifiers from the environment and requires code signing',
      'desktop macOS release signature > builds local macOS arm64 DMGs without release credentials or update metadata',
      'desktop macOS release signature > builds local macOS x64 DMGs without release credentials or update metadata',
    ],
  },
  {
    file: 'apps/desktop/tests/main-startup.spec.ts',
    reason: 'accountRpc',
    names: [
      'desktop main startup > shares login key discovery with onboarding and rejects foreign renderers',
      'focuses DSH once when browser authorization becomes failed',
      'focuses DSH once when browser authorization becomes expired',
      'opens Platform authorization in the effective light palette',
      'opens Platform authorization in the effective dark palette',
    ],
  },
  {
    file: 'apps/desktop/tests/main-startup.spec.ts',
    reason: 'analytics',
    names: [
      'desktop main startup > starts the Host without resolving Kit or writing a diagnostic file',
      'desktop main startup > settles analytics intake before locking API admission and continues after intake failure: accepted',
      'desktop main startup > settles analytics intake before locking API admission and continues after intake failure: failed',
      'desktop main startup > prepares recovery offscreen and starts one Host before choosing the first visible window',
    ],
  },
  {
    file: 'apps/desktop/tests/main-startup.spec.ts',
    reason: 'chromeFill',
    names: [
      'desktop main startup > paints the Windows workspace in its startup palette (dark=false)',
      'desktop main startup > tracks effective appearance changes and removes the listener when closed',
      'desktop main startup > covers the macOS vibrancy reattach gap with an opaque base while minimized or hidden',
    ],
  },
  {
    file: 'apps/desktop/tests/main-startup.spec.ts',
    reason: 'koreanDefault',
    names: [
      'desktop main startup > retains cached Chinese for a Host startup crash after the loading page reports English',
      'desktop main startup > records the restart confirmation on win32 in zh-CN',
      'desktop main startup > records the restart confirmation on win32 in en-US',
      'desktop main startup > records the restart confirmation on darwin in zh-CN',
      'desktop main startup > records the restart confirmation on darwin in en-US',
      'desktop main startup > drops a pending confirmation when a bypassing quit starts first',
      'desktop main startup > asks before quitting when the Host reports interruptible work and cancels without stopping anything',
      'desktop main startup > warns about running tasks when the inspection fails and quits directly on session end or a development restart',
      'desktop main startup > rechecks admission after approval and rejects work that started during confirmation',
      'desktop main startup > warns about active tasks and waits for a graceful Host exit after approval',
      'desktop main startup > keeps the Host running after a fullscreen timeout and accepts a later retry',
      'desktop main startup > restores a confirmed non-graceful exit without approving installation, mandatory: false',
      'desktop main startup > restores a confirmed non-graceful exit without approving installation, mandatory: true',
      'desktop main startup > does not replace a Host whose failed stop has not confirmed process exit',
      'desktop main startup > reports replacement startup failure without authorizing installation or retrying automatically',
      'desktop main startup > accepts Web fatal reports only from the primary application frame',
      'desktop main startup > ignores subresource failures and navigation cancellation but reports a failed main document',
      'desktop main startup > offers all recovery choices when resources fail before the Host starts',
      'desktop main startup > retains the document after a fatal preload failure and reports only the first error',
      'desktop main startup > retains the document after a fatal renderer failure and reports only the first error',
      'desktop main startup > writes the Host\'s own diagnostic into a startup-phase crash report when the Host reports a fatal error before ready',
      'desktop main startup > attaches the primary window\'s error-level console output to a running-phase Host crash report',
      'desktop main startup > waits for the diagnostic Worker (policy rejects=false, stuck=false)',
      'desktop main startup > waits for the diagnostic Worker (policy rejects=true, stuck=false)',
      'desktop main startup > waits for the diagnostic Worker (policy rejects=true, stuck=true)',
      'desktop main startup > fails an unpackaged launch that receives no primary runtime directory',
      'desktop main startup > keeps startup errors in the existing window without a retry handler',
      'desktop main startup > keeps recovery visible when the backend fails during the welcome preference read',
    ],
  },
  {
    file: 'apps/desktop/tests/main-startup.spec.ts',
    reason: 'menu',
    names: [
      'desktop main startup > groups localized DevTools before quit on darwin (en, packaged=true)',
      'desktop main startup > groups localized DevTools before quit on darwin (en, packaged=false)',
      'desktop main startup > groups localized DevTools before quit on darwin (zh-CN, packaged=true)',
      'desktop main startup > groups localized DevTools before quit on darwin (zh-CN, packaged=false)',
      'desktop main startup > groups localized DevTools before quit on win32 (en, packaged=true)',
      'desktop main startup > groups localized DevTools before quit on win32 (en, packaged=false)',
      'desktop main startup > groups localized DevTools before quit on win32 (zh-CN, packaged=true)',
      'desktop main startup > groups localized DevTools before quit on win32 (zh-CN, packaged=false)',
      'desktop main startup > groups localized DevTools before quit on linux (en, packaged=true)',
      'desktop main startup > groups localized DevTools before quit on linux (en, packaged=false)',
      'desktop main startup > groups localized DevTools before quit on linux (zh-CN, packaged=true)',
      'desktop main startup > groups localized DevTools before quit on linux (zh-CN, packaged=false)',
      'desktop main startup > offers the About command before other commands on darwin (packaged=true, locale=en-US)',
      'desktop main startup > offers the About command before other commands on darwin (packaged=false, locale=zh-CN)',
      'desktop main startup > offers the About command before other commands on win32 (packaged=true, locale=zh-CN)',
      'desktop main startup > offers the About command before other commands on win32 (packaged=false, locale=en-US)',
      'desktop main startup > checks updates from the application menu without offering disabled test authentication',
      'desktop main startup > maps Windows caption menus to localized native commands and rejects foreign popup requests',
      'desktop main startup > declares the platform application menus, with the product File, Edit, and Window menus on macOS (darwin)',
      'desktop main startup > declares the platform application menus, with the product File, Edit, and Window menus on macOS (linux)',
      'desktop main startup > localizes macOS application commands without changing the application name (en-US)',
      'desktop main startup > localizes macOS application commands without changing the application name (zh-CN)',
      'desktop main startup > explains downloading when checking from the menu without another update operation',
      'desktop main startup > explains verifying when checking from the menu without another update operation',
    ],
  },
  {
    file: 'apps/desktop/tests/main-startup.spec.ts',
    reason: 'updates',
    names: [
      'desktop main startup > suspends updates after an uncertain save and leaves recovery explicit',
      'desktop main startup > keeps the previous ready update installable after a channel save fails',
      'desktop main startup > keeps committed settings after apply failure and recovers through explicit reload',
      'desktop main startup > offers the actual settings file for malformed JSON without suggesting channel reselection',
      'desktop main startup > rereads a repaired file without writing it or restarting the shell',
      'desktop main startup > shows the invalid startup field and file path until a valid channel is applied',
      'desktop main startup > suppresses every test auth dialog for missing-file while continuing update checks',
      'desktop main startup > suppresses every test auth dialog for missing-field while continuing update checks',
      'desktop main startup > suppresses every test auth dialog for disabled while continuing update checks',
      'desktop main startup > keeps a received mandatory decision when test cookies expire with popups disabled',
      'desktop main startup > shows one explained startup login before Host readiness and joins concurrent checks without reopening it',
      'desktop main startup > requires explicit test login and handles returned without downloading',
      'desktop main startup > requires explicit test login and handles cancelled without downloading',
      'desktop main startup > requires explicit test login and handles failed without downloading',
      'desktop main startup > does not require gateway login to download an already available ordinary update',
      'desktop main startup > retains the embedded block and running Host after expired test login is cancelled',
      'desktop main startup > persists opt-in update evidence from the real main entry without private diagnostics',
      'desktop main startup > Host theme on win32 > applies light with system dark=true before revealing the workspace',
      'desktop main startup > Host theme on win32 > applies system with system dark=false before revealing the workspace',
      'desktop main startup > defers the downloaded-update confirmation until the hidden window is shown again',
      'desktop main startup > shares the failed-check deadline across focus and resume, while explicit checks reset polling',
      'desktop main startup > blocks subsequent product operations without stopping the Host and clears only on a fresh no-force policy',
      'desktop main startup > keeps one checking dialog open until the manual check settles, then reports the current version',
      'desktop main startup > discards a manual check result after switching channel: \'available\'',
      'desktop main startup > discards a manual check result after switching channel: \'idle\'',
      'desktop main startup > discards a manual check result after switching channel: \'error\'',
      'desktop main startup > reports a manual check failure without offering a download',
      'desktop main startup > reports a stale download confirmation as a download failure',
      'desktop main startup > keeps policy failures silent while an ordinary update proceeds',
      'desktop main startup > does not wait for a pending policy request before proceeding with an ordinary update',
      'desktop main startup > lets a confirmed mandatory policy preempt an ordinary result dialog',
      'desktop main startup > handles a deferred authentication failure with popup permission false',
      'desktop main startup > handles a deferred authentication failure with popup permission true',
      'desktop main startup > downloads on the first click and opens installation confirmation only after readiness',
      'desktop main startup > falls back to native downloading status without changing the message or restarting the update',
      'desktop main startup > falls back to native verifying status without changing the message or restarting the update',
      'desktop main startup > logs native status fallback failure without rejecting the user action',
    ],
  },
  {
    file: 'apps/desktop/tests/main-startup.spec.ts',
    reason: 'menuLabels',
    names: [
      'desktop main startup > retains macOS native editing actions on right-click and only copy for selected read-only text',
    ],
  },
  {
    file: 'apps/desktop/tests/package-macos.spec.ts',
    reason: 'identity',
    names: [
      'parallel macOS artifacts > overlaps notarization on isolated arm64 copies and promotes only completed payloads',
      'parallel macOS artifacts > overlaps notarization on isolated x64 copies and promotes only completed payloads',
      'parallel macOS artifacts > collects both failures after both lanes release their copies and publishes neither payload',
    ],
  },
  {
    file: 'apps/desktop/tests/packaged-runtime-verification.spec.ts',
    reason: 'appVersion',
    names: [
      'packaged runtime verification > does not let a build version change what the bundled runtime must declare',
    ],
  },
  {
    file: 'apps/desktop/tests/quit-confirmation.spec.ts',
    reason: 'productName',
    names: [
      'DesktopQuitConfirmation > shows the macOS alert with the warning icon, Chinese copy, and Quit as the default right-hand button',
      'DesktopQuitConfirmation > shows the Windows task dialog with the application icon and plain buttons in English',
    ],
  },
  {
    file: 'apps/desktop/tests/runtime-preparation.spec.ts',
    reason: 'command',
    names: [
      'prepares mac-arm64 with one pnpm distribution and its CLI resources',
      'prepares mac-x64 with one pnpm distribution and its CLI resources',
      'prepares win-x64 with one pnpm distribution and its CLI resources',
    ],
  },
  {
    file: 'apps/desktop/tests/tray.spec.ts',
    reason: 'productName',
    names: [
      'shows the application icon with its name as the tooltip and an Open / Quit menu',
      'relabels the menu in the current locale and ignores relabel after disposal',
    ],
  },
  {
    file: 'apps/desktop/tests/welcome-host.spec.ts',
    reason: 'accountRpc',
    names: [
      'desktop welcome Web operations > authenticates with the explicit Host cookie and stores only through the configured credential reference',
    ],
  },
  {
    file: 'apps/desktop/tests/welcome-renderer.client.spec.tsx',
    reason: 'moranWelcome',
    names: [
      'desktop welcome presentation > renders the zh-CN entry and API-key step',
      'desktop welcome presentation > renders the en entry and API-key step',
      'desktop welcome presentation > sends one trimmed key, prevents competing actions, and clears it after saving',
      'desktop welcome presentation > rejects invalid input before sending it: ',
      'desktop welcome presentation > rejects invalid input before sending it: bad key',
      'desktop welcome presentation > rejects invalid input before sending it: 密钥',
      'desktop welcome presentation > rejects invalid input before sending it: DEEPSEEK_API_KEY=sk-example',
      'desktop welcome presentation > rejects invalid input before sending it: "sk-example"',
      'desktop welcome presentation > rejects invalid input before sending it: `sk-example`',
      'desktop welcome presentation > retains an unsaved draft and allows retry after a refused save',
      'desktop welcome presentation > skips without saving and starts a fresh renderer at the entry again',
      'desktop welcome presentation > returns to the entry without saving and clears the draft and validation error',
      'renders zh-CN timeout with manual retry and API-key alternative',
      'renders en timeout with manual retry and API-key alternative',
      'renders zh-CN browser fallback and copies only the active login link',
      'renders en browser fallback and copies only the active login link',
      'keeps a newer account notification when the start response arrives late',
      'does not restore a copied-link status after leaving the waiting phase',
      'keeps the key draft while account notifications arrive and releases the subscription on unmount',
      'restores the copy action after copied feedback and cleans up on unmount',
      'restores the copy action after failed feedback and cleans up on unmount',
      'keeps the expiry notice visible after returning to Welcome: zh-CN',
      'keeps the expiry notice visible after returning to Welcome: en',
      'does not infer a notification from a retained expired account snapshot',
      'keeps the entry usable when notification IPC fails',
      'ignores a notification received after its renderer unmounts',
      'returns from completed sign-in to the initial page after sign-out: zh-CN',
      'returns from completed sign-in to the initial page after sign-out: en',
      'reports each return to the welcome entry once, including account cancellation',
    ],
  },
  {
    file: 'apps/desktop/tests/welcome-startup.spec.ts',
    reason: 'moranWelcome',
    names: [
      'starts welcome onboarding without carrying update focus into login or skip (Windows update=false)',
      'starts welcome onboarding without carrying update focus into login or skip (Windows update=true)',
    ],
  },
  {
    file: 'apps/desktop/tests/windows-update-publisher.spec.ts',
    reason: 'identity',
    names: [
      'Windows update publisher > supplies publisher metadata with explicit Windows target = true',
      'Windows update publisher > supplies publisher metadata with explicit Windows target = false',
    ],
  },
  {
    file: 'packages/api/workspace-controller/tests/default-directory.host.spec.ts',
    reason: 'defaultWorkspace',
    names: [
      'system Documents directory > uses the darwin account directory and preserves spaces and Unicode',
      'system Documents directory > uses the win32 account directory and preserves spaces and Unicode',
      'system Documents directory > uses the linux account directory and preserves spaces and Unicode',
      'system Documents directory > uses the configured directory without a system lookup',
    ],
  },
  {
    file: 'packages/api/workspace-controller/tests/workspace-controller.host.spec.ts',
    reason: 'defaultWorkspace',
    names: [
      'first-use Remote > returns a durable Workspace named after its fixed directory without allocating a Session',
    ],
  },
  {
    file: 'packages/client/ui-layout/tests/app-frame.client.spec.tsx',
    reason: 'layout10',
    names: [
      'AppFrame > renders owner props for the default sidebar and prospective right panel',
      'AppFrame > renders the column and bottom outlets without a current Session',
      'AppFrame > keeps Windows caption controls mounted at 1920px with a zero-width collapsed column',
      'AppFrame > keeps Windows caption controls mounted at 390px with a zero-width collapsed column',
      'AppFrame > keeps the closed sidebar mounted at its 56px rail without a handle',
      'AppFrame > mounts the shell.leading seat only while the darwin collapse hides the column',
      'AppFrame > switches only the keyed main outlet when the active panel changes',
      'AppFrame normal width concessions > centers the sidebar while folded in landscape and restores its width without remounting',
      'AppFrame normal width concessions > shrinks the right panel to 300px, drops its track, and only then squeezes center',
      'AppFrame normal width concessions > uses the post-collapse left rail to permit a narrow first opening',
      'AppFrame normal width concessions > reports eligibility at 768px',
      'AppFrame normal width concessions > reports eligibility at 767px',
      'AppFrame normal width concessions > reports eligibility at 700px',
      'AppFrame normal width concessions > auto-collapses only below 1024px and preserves the wide sidebar preference',
      'AppFrame normal width concessions > re-expands a wide-closed sidebar at the default width while narrow',
      'AppFrame right panel presentation > releases the fullscreen track with the instant marker while clearing fullscreen',
      'AppFrame right panel presentation > marks restoration instant without suppressing the following normal close',
      'AppFrame right panel presentation > preserves normal tracks through fullscreen and hides the outer resize handle',
      'AppFrame right panel presentation > inserts a fullscreen track and its transition-suppression marker in the same render',
      'AppFrame right panel presentation > retains fullscreen without a track when normal columns cannot fit',
      'AppFrame right panel presentation > keeps resolved panel width independent of the requested track',
      'AppFrame pointer resizing > updates columns during the gesture and freezes the drag-start width',
      'AppFrame pointer resizing > starts a conceded right drag at its actual width, shared by panel and track',
      'AppFrame pointer resizing > commits the pointerup coordinate and cancels its pending animation frame',
      'AppFrame pointer resizing > ignores uncaptured motion, secondary buttons, and a second pointer',
      'AppFrame pointer resizing > ends pointercancel without committing queued motion',
      'AppFrame pointer resizing > ends lostpointercapture without committing queued motion',
      'sidebar drawer > keeps the main content at full width while opening and closing the retained drawer',
      'sidebar drawer > closes the drawer on navigation and restores the rail at 768px',
    ],
  },
  {
    file: 'packages/client/ui-layout/tests/apply.client.spec.ts',
    reason: 'layout10',
    names: [
      'ui-layout client apply > keeps Desktop sidebar shortcuts behind a foreground modal',
    ],
  },
  {
    file: 'packages/client/ui-layout/tests/columns.client.spec.ts',
    reason: 'layout10',
    names: [
      'computeColumns > keeps only the left rail when both panels are closed',
      'computeColumns > solves frame 756 and sidebar 0 to right 300 and center 400',
      'computeColumns > solves frame 755 and sidebar 0 to right 0 and center 699',
      'computeColumns > solves frame 455 and sidebar 0 to right 0 and center 399',
      'computeColumns > solves frame 20 and sidebar 0 to right 0 and center 0',
    ],
  },
  {
    file: 'packages/client/ui-layout/tests/layout-store.client.spec.ts',
    reason: 'layout10',
    names: [
      'createLayoutStore > starts with the default sidebar and no right panel preference',
      'createLayoutStore > creates independent instances without browser persistence',
      'createLayoutStore > toggles the wide sidebar between closed and default width',
    ],
  },
  {
    file: 'packages/client/ui-theme/tests/app-region-styles.client.spec.ts',
    reason: 'layout10',
    names: [
      'window drag-region ownership > finds the drag mark on exactly the chrome rows the manifest names',
    ],
  },
  {
    file: 'packages/client/ui-theme/tests/elevation-styles.client.spec.ts',
    reason: 'userInputDesign',
    names: [
      'neutral solid borders are hairlines > keeps literal neutral inset strokes at or below 0.5px under packages/',
    ],
  },
  {
    file: 'packages/client/ui-theme/tests/menu-surfaces.client.spec.ts',
    reason: 'pickerPanel',
    names: [
      'shared menu material > requires shared material outside the schedule-owned menu and clock picker',
    ],
  },
  {
    file: 'packages/client/ui-workspace/tests/browser-styles.client.spec.ts',
    reason: 'layout10',
    names: [
      'WorkspaceBrowser.module.css list > keeps the overflow control, search field, and row heights',
    ],
  },
  {
    file: 'scripts/client-build-environment.client.spec.ts',
    reason: 'identity',
    names: [
      'client build environment > inherits public values by default and isolates an explicit official profile',
      'client build environment > isolates local branding while retaining repository metadata (dirty=undefined)',
      'client build environment > isolates local branding while retaining repository metadata (dirty=true)',
      'client build environment > isolates local branding while retaining repository metadata (dirty=false)',
      'client build environment > owns repository version, commit, and dirty metadata for complete builds',
    ],
  },
  {
    file: 'scripts/shipped-locales.spec.ts',
    reason: 'koreanDefault',
    names: [
      'matches Desktop dictionaries, resolution and installer resources to the shipped catalog',
    ],
  },
]
