/**
 * 수업 대화가 읽고 쓰는 폴더 배치와 수업 사본의 digest.
 *
 * ```
 * <학생 수업 폴더 루트>/
 * ├─ <수업 id>/                  받은 수업(반 서비스 `installVersion`이 새 버전으로 바꾼다)
 * ├─ .copies/<수업 id>/<버전>/   대화를 열 때 뜬 버전 고정 사본(바꾸지 않는다)
 * ├─ .copies/<수업 id>/.sessions.json   사본마다 묶인 대화(정리 규칙은 `copies.ts`)
 * └─ .work/<수업 id>/            학생 수업 대화의 작업 공간(cwd)
 * <수업 묶음 루트>/
 * ├─ <수업 id>/                  선생님이 고치는 초안
 * ├─ .test-copies/<수업 id>/<digest 앞 16자>/   '학생으로 시험' 때 뜬 초안 사본
 * └─ .test-work/<수업 id>/       '학생으로 시험'의 작업 공간
 * ```
 *
 * 사본은 작업 공간 밖에 있어 `workspace-write` 상한 아래의 AI가 수업 파일을 고칠 수 없다. 이름이 `.`으로 시작하는
 * 폴더라 수업 목록과 묶음 읽기(`readLessonFiles`)가 건너뛴다.
 * @module @morancode/literacy/runtime/layout
 */

import { createHash } from 'node:crypto'
import { cp, mkdir, readdir, readFile, stat } from 'node:fs/promises'
import { join, relative } from 'node:path'
import type { VersionContentFile } from '../classroom/model.ts'

/** 학생 수업 폴더 루트 아래 버전 사본 폴더 이름. */
export const COPIES_DIR = '.copies'
/** 학생 수업 폴더 루트 아래 작업 공간 폴더 이름. */
export const WORK_DIR = '.work'
/** 수업 묶음 루트 아래 시험 사본 폴더 이름. */
export const TEST_COPIES_DIR = '.test-copies'
/** 수업 묶음 루트 아래 시험 작업 공간 폴더 이름. */
export const TEST_WORK_DIR = '.test-work'
/** 수업 폴더로 옮겨 두는 사본 폴더(자료 · 도구). */
export const SHARED_FOLDERS: readonly string[] = ['자료', '도구']

/**
 * 버전 사본 폴더.
 * @param studentRoot - 학생 수업 폴더 루트.
 * @param lessonId - 수업 id.
 * @param version - 버전.
 * @returns 사본 폴더 경로.
 */
export function lessonCopyDir(studentRoot: string, lessonId: string, version: string): string {
  return join(studentRoot, COPIES_DIR, lessonId, version)
}

/**
 * 시험 사본 폴더.
 * @param lessonsRoot - 수업 묶음 루트.
 * @param lessonId - 수업 id.
 * @param digest - 초안 digest.
 * @returns 사본 폴더 경로.
 */
export function testCopyDir(lessonsRoot: string, lessonId: string, digest: string): string {
  return join(lessonsRoot, TEST_COPIES_DIR, lessonId, digest.slice(0, 16))
}

/**
 * 루트 아래 사본 폴더 두 층(`<수업 id>/<버전 또는 digest>`)을 모두 찾는다. 다시 켠 뒤 수업 프리셋을 되살리는 데 쓴다.
 * @param root - `.copies` 또는 `.test-copies` 폴더.
 * @returns 수업 id와 사본 폴더.
 */
export async function listCopyFolders(root: string): Promise<readonly { readonly lessonId: string; readonly dir: string }[]> {
  const found: { lessonId: string; dir: string }[] = []
  for (const lesson of await readdirIfPresent(root)) {
    if (!lesson.isDirectory() || lesson.name.startsWith('.')) continue
    for (const copy of await readdirIfPresent(join(root, lesson.name))) {
      if (copy.isDirectory() && !copy.name.startsWith('.')) found.push({ lessonId: lesson.name, dir: join(root, lesson.name, copy.name) })
    }
  }
  return found
}

async function assertNoSymlinks(dir: string): Promise<void> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  for (const entry of entries) {
    const segments = [...relative(dir, entry.parentPath).split(/[\\/]/).filter(part => part !== ''), entry.name]
    if (segments.some(segment => segment.startsWith('.'))) continue
    if (entry.isSymbolicLink()) {
      throw new Error(`lesson folder cannot contain symbolic links: ${segments.join('/')}`)
    }
  }
}

/**
 * 수업 폴더의 digest. 이름이 `.`으로 시작하지 않는 모든 파일을 묶음 상대 경로(`/` 구분) 순으로 늘어놓고
 * 줄마다 `<파일 sha256>  <경로>\n`을 쓴 글의 sha256이다(`sha256sum` 목록과 같은 꼴). 받기는 서버가 준 파일별
 * sha256으로 같은 값을 만들어 견줄 수 있다.
 * @param dir - 수업 폴더.
 * @returns sha256 소문자 hex.
 * @throws 폴더를 읽을 수 없거나 심볼릭 링크가 있을 때 오류.
 */
export async function digestLessonDir(dir: string): Promise<string> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  const lines: string[] = []
  for (const entry of entries) {
    const segments = [...relative(dir, entry.parentPath).split(/[\\/]/).filter(part => part !== ''), entry.name]
    if (segments.some(segment => segment.startsWith('.'))) continue
    if (entry.isSymbolicLink()) {
      throw new Error(`lesson folder cannot contain symbolic links: ${segments.join('/')}`)
    }
    if (!entry.isFile()) continue
    const bytes = await readFile(join(entry.parentPath, entry.name))
    lines.push(`${createHash('sha256').update(bytes).digest('hex')}  ${segments.join('/')}\n`)
  }
  lines.sort((a, b) => a.slice(66).localeCompare(b.slice(66)))
  return createHash('sha256').update(lines.join('')).digest('hex')
}

/**
 * 서버가 내려준 버전 파일 묶음으로 {@link digestLessonDir}과 같은 규칙의 digest를 계산한다.
 * @param files - 서버 버전 파일 목록.
 * @returns sha256 소문자 hex.
 */
export function digestVersionFiles(files: readonly VersionContentFile[]): string {
  const lines: string[] = []
  for (const file of files) {
    const segments = file.path.split('/').filter(part => part !== '')
    if (segments.some(segment => segment.startsWith('.'))) continue
    const bytes = file.kind === 'text' ? Buffer.from(file.content, 'utf8') : file.data
    lines.push(`${createHash('sha256').update(bytes).digest('hex')}  ${segments.join('/')}\n`)
  }
  lines.sort((a, b) => a.slice(66).localeCompare(b.slice(66)))
  return createHash('sha256').update(lines.join('')).digest('hex')
}

/**
 * 폴더를 통째로 복사한다. 대상이 이미 있으면 두고 간다(사본은 바꾸지 않는다).
 * @param from - 원본 폴더.
 * @param to - 대상 폴더.
 * @returns 새로 복사했는지.
 */
export async function copyFolderOnce(from: string, to: string): Promise<boolean> {
  await assertNoSymlinks(from)
  if (await exists(to)) return false
  await mkdir(join(to, '..'), { recursive: true })
  await cp(from, to, { recursive: true, filter: source => !relative(from, source).split(/[\\/]/).some(part => part.startsWith('.')) })
  return true
}

/**
 * 수업 폴더(작업 공간)를 만들고, 사본의 자료 · 도구 가운데 아직 없는 파일만 옮겨 둔다. 학생이 고친 파일은 덮지 않는다.
 * @param copyDir - 수업 사본 폴더.
 * @param workDir - 수업 폴더.
 * @returns 끝나면.
 */
export async function prepareWorkFolder(copyDir: string, workDir: string): Promise<void> {
  await assertNoSymlinks(copyDir)
  await mkdir(workDir, { recursive: true })
  for (const folder of SHARED_FOLDERS) {
    if (!await exists(join(copyDir, folder))) continue
    await cp(join(copyDir, folder), join(workDir, folder), { recursive: true, force: false, errorOnExist: false })
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch (_missing: unknown) {
    // 없는 경로만 이 길로 온다고 보지 않는다: 읽을 수 없는 경로도 '없음'으로 다루고, 뒤의 cp/readdir이 진짜 오류를 낸다.
    return false
  }
}

async function readdirIfPresent(dir: string) {
  try {
    return await readdir(dir, { withFileTypes: true })
  } catch (error: unknown) {
    // 사본 폴더는 첫 수업을 받을 때 생긴다. 아직 없으면 사본이 없는 것이다.
    if ((error as { code?: unknown }).code === 'ENOENT') return []
    throw error
  }
}
