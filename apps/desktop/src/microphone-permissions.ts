/** Microphone access belongs to the primary application frame and the operating system. */
import { systemPreferences, type Session, type WebContents } from 'electron'

function applicationFrame(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'dsh-app:' && parsed.hostname === 'app'
  } catch (_error) { return false /* Invalid frame URLs cannot request microphone access. */ }
}

const ALLOWED_PRIMARY_PERMISSIONS: ReadonlySet<string> = new Set([
  'clipboard-sanitized-write',
])

function isOwnedPrimaryMainFrame(
  contents: WebContents | null | undefined,
  primary: () => WebContents | undefined,
  isMainFrame: boolean,
  url: string,
): boolean {
  return contents != null && contents === primary() && isMainFrame && applicationFrame(url)
}

/**
 * Enforce deny-by-default permissions on the desktop session, permitting only
 * audio-only microphone access and explicitly allowlisted clipboard writes from
 * the owned primary application frame (`dsh-app://app`). Sandboxed preview
 * iframes and external frames are denied every permission.
 * @param session - application's browser session.
 * @param primary - current primary window contents, absent while no window is open.
 */
export function installMicrophonePermissions(session: Pick<Session, 'setPermissionCheckHandler' | 'setPermissionRequestHandler'>, primary: () => WebContents | undefined): void {
  session.setPermissionCheckHandler((contents, permission, origin, details) => {
    if (!isOwnedPrimaryMainFrame(contents, primary, details.isMainFrame, origin)) return false
    if (ALLOWED_PRIMARY_PERMISSIONS.has(permission)) return true
    if (permission !== 'media') return false
    return details.mediaType === 'audio'
      && (process.platform !== 'darwin' || systemPreferences.getMediaAccessStatus('microphone') === 'granted')
  })
  session.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (!isOwnedPrimaryMainFrame(contents, primary, details.isMainFrame, details.requestingUrl)) {
      callback(false)
      return
    }
    if (ALLOWED_PRIMARY_PERMISSIONS.has(permission)) {
      callback(true)
      return
    }
    if (permission !== 'media') {
      callback(false)
      return
    }
    const audioOnly = 'mediaTypes' in details && details.mediaTypes.length === 1 && details.mediaTypes[0] === 'audio'
    if (!audioOnly) { callback(false); return }
    if (process.platform !== 'darwin') { callback(true); return }
    void systemPreferences.askForMediaAccess('microphone').then(callback, () => { callback(false) })
  })
}
