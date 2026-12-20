/**
 * Host보다 앞서는 MoRan 로그인 단계. `main.ts`의 부트스트랩이 `main()` 전에 부른다.
 * 1. `credentials.json`만 보고(네트워크 없음) 앱을 열 수 있는 계정인지 판정한다. 계정이 없고 로그인 없이 시작하기 표시
 *    (`local-start.ts`)가 있으면 로컬 모드로 연다.
 * 2. 둘 다 아니면 환영 창에서 기기 로그인, '연수 코드로 시작', 'API 키로 시작'(로그인 없이 시작하기) 가운데 하나를 받는다. 창을 닫으면 앱을 끝낸다.
 *    저장된 연수 코드 자격의 기간이 끝나 환영 창으로 왔으면 창이 그 사실을 한 번 알린다.
 * 3. `process.env.DSH_HOME`을 계정 모드는 `<MORAN_HOME>/accounts/<key>/desktop`, 로컬 모드는 `<MORAN_HOME>/local/desktop`으로 정한다.
 *    `main()`의 `resolveDesktopPaths()`와 Host가 이 값을 그대로 쓴다. 로컬 모드에서는 `MORAN_DESKTOP_LOCAL=1`도 둔다.
 * 로그인 뒤(또는 로그인 없이 시작하기를 고른 뒤) 환영 창은 진행 상태로 남아 있다가 작업 창이 처음 보일 때 닫힌다.
 * 환영 창은 Host보다 앞이라 API 키를 받지 않는다. 키는 작업 창의 설정 › 모델 탭에서 넣는다.
 */

import { app, BrowserWindow, clipboard, shell } from 'electron'
import type { DesktopLocale } from '../locale.ts'
import { WELCOME_IPC, type WelcomeNotice } from '../welcome-api.ts'
import { openWelcomeWindow } from '../welcome-window.ts'
import { decideMoranStartup, type MoranAccountInfo, type MoranActiveAccount } from './account.ts'
import { getMoranPublicUrl, resolveMoranHome } from './config.ts'
import { moranCredentialsPath, readMoranCredentials } from './credentials.ts'
import { moranDesktopHomePaths, openMoranDesktopHome } from './desktop-home.ts'
import { MORAN_LOCAL_ENV, moranLocalStartPath, readMoranLocalStart, writeMoranLocalStart } from './local-start.ts'
import { MoranLoginController } from './login-controller.ts'
import { MORAN_NAME_ENVIRONMENT } from './product-names.ts'

let activeAccount: MoranActiveAccount | undefined
let localMode = false

/** @returns 이 실행이 쓰는 계정. `ensureMoranAccount`가 끝나기 전과 로컬 모드에서는 null. */
export function moranAccountInfo(): MoranAccountInfo | null {
  return activeAccount?.info ?? null
}

/** @returns 이 실행이 로그인 없이 연 로컬 모드인지. `ensureMoranAccount`가 끝나기 전에는 false. */
export function moranLocalMode(): boolean {
  return localMode
}

/**
 * 앱을 열 계정(또는 로컬 모드)을 정하고 `DSH_HOME`을 그 폴더로 둔다.
 * 실행 중에 바깥에서 준 `DSH_HOME`과 `MORAN_DESKTOP_LOCAL`도 덮는다(계정·로컬 대화가 섞이지 않게 하려는 것).
 * @param locale - 환영 창 문구를 고를 셸 로케일.
 * @returns 계정이나 로컬 모드가 정해진 뒤. 사용자가 환영 창을 닫으면 끝나지 않고 앱이 종료된다.
 */
export async function ensureMoranAccount(locale: DesktopLocale): Promise<void> {
  const moranHome = resolveMoranHome()
  const credentialsPath = moranCredentialsPath(moranHome)
  const localStartPath = moranLocalStartPath(moranHome)
  const decision = decideMoranStartup(readMoranCredentials(credentialsPath), readMoranLocalStart(localStartPath))
  const notice = decision.kind === 'sign-in' && decision.reason === 'training-expired' ? 'training-expired' : undefined
  const start = decision.kind === 'ready' ? decision.account
    : decision.kind === 'local' ? 'local' : await startThroughWelcome(locale, credentialsPath, localStartPath, notice)
  // main()의 프로필 만들기와 진단 문구가 이 이름을 쓴다.
  Object.assign(process.env, MORAN_NAME_ENVIRONMENT)
  // 옛 이름의 홈을 옮기는 일은 여기서, Host가 홈을 열기 전에 한 번 한다.
  process.env.DSH_HOME = openMoranDesktopHome(moranDesktopHomePaths(moranHome, start))
  if (start === 'local') {
    activeAccount = undefined
    localMode = true
    process.env[MORAN_LOCAL_ENV] = '1'
    return
  }
  activeAccount = start
  localMode = false
  // 계정 모드에서는 로컬 모드 변수를 남기지 않는다(Host 환경은 moranHostEnvironment가 다시 맞춘다).
  Reflect.deleteProperty(process.env, MORAN_LOCAL_ENV)
}

async function startThroughWelcome(
  locale: DesktopLocale, credentialsPath: string, localStartPath: string, notice: WelcomeNotice | undefined,
): Promise<MoranActiveAccount | 'local'> {
  // 창이 열리기 전에 만든 상태도 열린 뒤의 창으로 보낸다.
  const target: { window?: BrowserWindow } = {}
  const publicUrl = getMoranPublicUrl()
  const expectedUrl = URL.parse(publicUrl)
  const isLoopback = (hostname: string): boolean => {
    const clean = hostname.toLowerCase().replace(/\.+$/u, '')
    return clean === 'localhost' || clean === '127.0.0.1' || clean === '[::1]'
  }
  const stripWww = (hostname: string): string => hostname.toLowerCase().replace(/^www\./u, '')
  const controller = new MoranLoginController({
    publicUrl,
    credentialsPath,
    // 개발 실행에서 MORAN_DESKTOP_OPEN_BROWSER=0이면 브라우저를 열지 않는다(화면 확인용, DSH_DESKTOP_OPEN_DEVTOOLS와 같은 꼴).
    openExternal: (url) => {
      const parsed = URL.parse(url)
      const sameLoopback = parsed !== null && expectedUrl !== null
        && isLoopback(expectedUrl.hostname) && isLoopback(parsed.hostname) && parsed.port === expectedUrl.port
      const sameHost = parsed !== null && expectedUrl !== null
        && parsed.protocol === expectedUrl.protocol && parsed.port === expectedUrl.port
        && stripWww(parsed.hostname) === stripWww(expectedUrl.hostname)
      if (parsed === null
        || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')
        || parsed.username !== ''
        || parsed.password !== ''
        || (!sameLoopback && !sameHost)) {
        return Promise.reject(new Error('Refused to open untrusted sign-in URL'))
      }
      return !app.isPackaged && process.env.MORAN_DESKTOP_OPEN_BROWSER === '0' ? Promise.resolve() : shell.openExternal(parsed.href)
    },
    writeClipboard: text => clipboard.writeText(text),
    publish: (view) => {
      const window = target.window
      if (window !== undefined && !window.isDestroyed()) window.webContents.send(WELCOME_IPC.state, view)
    },
  })
  let entered = false
  let pendingNotice = notice
  let chooseLocal: () => void = () => {}
  const localChosen = new Promise<'local'>((resolve) => { chooseLocal = () => { resolve('local') } })
  const welcome = await openWelcomeWindow(locale, {
    analyticsEnabled: () => Promise.resolve(false),
    // 알림은 한 번만 준다(창을 다시 그려도 다시 뜨지 않게).
    takeNotice: () => {
      const taken = pendingNotice
      pendingNotice = undefined
      return Promise.resolve(taken)
    },
    startSignIn: () => controller.start(),
    cancelSignIn: id => controller.cancel(id),
    copySignInLink: id => controller.copyLink(id),
    // MoRan 환영 창은 API 키를 받지 않는다(Host보다 앞이라 저장할 곳이 없다).
    saveApiKey: () => Promise.resolve({ ok: false }),
    // 'API 키로 시작': 표시를 저장한 뒤에만 로컬 모드로 넘어간다. 저장하지 못하면 던지고 환영 창이 알린다.
    skip: () => {
      writeMoranLocalStart(localStartPath)
      chooseLocal()
      return Promise.resolve()
    },
    // '연수 코드로 시작': 저장까지 끝나면 controller.signedIn이 풀려 계정 모드로 넘어간다.
    redeemTrainingCode: code => controller.redeemTraining(code),
  })
  target.window = welcome
  const focus = (): void => {
    if (welcome.isDestroyed()) return
    if (welcome.isMinimized()) welcome.restore()
    welcome.show()
    welcome.focus()
  }
  // main()의 단일 인스턴스 처리기는 아직 없다. 두 번째 실행은 이 창을 앞으로 가져온다.
  app.on('second-instance', focus)
  welcome.once('closed', () => {
    app.off('second-instance', focus)
    controller.dispose()
    if (!entered) app.quit()
  })
  const start = await Promise.race([controller.signedIn, localChosen])
  entered = true
  closeWhenWorkspaceShows(welcome)
  return start
}

/** 작업 창(다음에 보이는 BrowserWindow)이 뜨면 환영 창을 닫는다. 그 사이 Host가 뜨는 동안 대기 화면이 보인다. */
function closeWhenWorkspaceShows(welcome: BrowserWindow): void {
  const watch = (_event: Electron.Event, created: BrowserWindow): void => {
    created.once('show', () => {
      app.off('browser-window-created', watch)
      if (!welcome.isDestroyed()) welcome.close()
    })
  }
  app.on('browser-window-created', watch)
  welcome.once('closed', () => { app.off('browser-window-created', watch) })
}
