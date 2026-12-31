/**
 * MoRanCode 포크의 vitest 설정 파일(루트 `vitest.config.ts`의 setupFiles).
 *
 * 1. `MORAN_HOME`이 없으면 가짜 교사 `credentials.json`을 둔 임시 폴더로 정한다. 셸의 `ensureMoranAccount`가
 *    사용자의 실제 `~/.moran`을 읽거나, 자격 증명이 없어 환영 창을 기다리며 멈추지 않게 한다. 네트워크는 쓰지 않는다.
 * 2. `scripts/moran-excluded-tests.ts`에 이름이 있는 upstream 테스트를 그 자리에서 건너뛴다(같은 파일의 다른 테스트는 돈다).
 * @module
 */

import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { beforeEach } from 'vitest'
import { MORAN_EXCLUSION_REASONS, MORAN_SKIPPED_TESTS } from './moran-excluded-tests.ts'

if (process.env.MORAN_HOME === undefined || process.env.MORAN_HOME === '') {
  // 실행마다 폴더를 남기지 않도록 고정 폴더 하나를 쓴다. 다른 워커가 반쯤 쓴 파일을 읽지 않게 임시 파일을 옮겨 놓는다.
  const moranHome = join(tmpdir(), 'moran-desktop-test-home')
  const credentials = join(moranHome, 'credentials.json')
  if (!existsSync(credentials)) {
    mkdirSync(moranHome, { recursive: true, mode: 0o700 })
    const staged = `${credentials}.${process.pid}.tmp`
    writeFileSync(staged, JSON.stringify({
      version: 1,
      token: 'moran-test-token',
      publicUrl: 'https://www.moran.school',
      username: 'moran-test-teacher',
      role: 'teacher',
      name: 'MoRan Test Teacher',
      organization: 'MoRan Test School',
      savedAt: '2026-11-30T00:00:00.000Z',
    }), { mode: 0o600 })
    renameSync(staged, credentials)
  }
  process.env.MORAN_HOME = moranHome
}

const skipped = new Map<string, Map<string, string>>()
for (const entry of MORAN_SKIPPED_TESTS) {
  const names = skipped.get(entry.file) ?? new Map<string, string>()
  for (const name of entry.names) names.set(name, `MoRan fork: ${MORAN_EXCLUSION_REASONS[entry.reason].why}`)
  skipped.set(entry.file, names)
}

interface NamedTask {
  readonly name: string
  readonly suite?: NamedTask
}

function fullName(task: NamedTask, file: NamedTask): string {
  const names: string[] = []
  for (let node: NamedTask | undefined = task; node !== undefined && node !== file; node = node.suite) names.unshift(node.name)
  return names.join(' > ')
}

// test.extend 픽스처를 쓰는 파일에서도 돌도록 첫 인자는 구조 분해 꼴이어야 한다(vitest FixtureParseError).
beforeEach(({ task, skip }) => {
  const file = task.file
  // jsdom 환경에서는 import.meta.url이 file: 주소가 아니라 저장소 루트를 쓰지 않고 경로 끝으로 맞춘다.
  const path = `/${file.filepath.split(sep).join('/')}`
  const names = [...skipped].find(([listed]) => path.endsWith(`/${listed}`))?.[1]
  const reason = names?.get(fullName(task, file))
  // MORAN_RUN_EXCLUDED=1: 목록의 테스트도 돌려 아직 실패하는지 본다(upstream을 올린 뒤 목록을 줄일 때).
  if (reason !== undefined && process.env.MORAN_RUN_EXCLUDED !== '1') skip(reason)
})
