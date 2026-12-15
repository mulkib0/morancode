import { randomUUID } from 'node:crypto'
import { renameSync, rmSync } from 'node:fs'
import { decideMoranStartup, type MoranActiveAccount } from './account.ts'
import { readMoranCredentials, writeMoranCredentials } from './credentials.ts'
import { trainingProfile } from './training-profile.ts'

/**
 * CLI가 다른 계정으로 로그인했거나 연수가 끝나면 수정하지 않는다.
 * @param active - 이번 실행을 연 계정.
 * @param input - 작업 창이 보낸 소속과 성명.
 * @param path - 로그인 파일 경로.
 * @returns 교체에 성공한 계정. 실패하면 기존 파일과 화면을 유지한다.
 */
export function saveTrainingProfile(
  active: MoranActiveAccount | undefined, input: unknown, path: string,
): MoranActiveAccount | undefined {
  const profile = trainingProfile(input)
  if (profile === undefined || active?.info.training === undefined) return undefined
  const stored = readMoranCredentials(path)
  if (stored?.kind !== 'training' || stored.username !== active.info.username || stored.publicUrl !== active.publicUrl
    || (stored.expiresAt ?? null) !== active.info.training.expiresAt) return undefined
  const next = { ...stored, name: profile.name, trainingAffiliation: profile.affiliation }
  const decision = decideMoranStartup(next)
  if (decision.kind !== 'ready') return undefined
  const temporary = `${path}.${randomUUID()}.tmp`
  try {
    writeMoranCredentials(next, temporary)
    renameSync(temporary, path)
    return decision.account
  } catch {
    rmSync(temporary, { force: true })
    return undefined
  }
}
