/**
 * 수업 폴더 ↔ 버전 파일. 올릴 때는 폴더를 읽어 {@link VersionFile} 목록을 만들고, 내려받은 버전은 경로 규칙을 다시 확인한 뒤
 * 새 폴더에 쓰고 한 번에 바꿔 넣는다(쓰다 실패하면 원래 폴더가 그대로 남는다).
 * @module @morancode/literacy/classroom/folders
 */

import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import { LiteracyClassroomError } from './errors.ts'
import { lessonFileKind, normalizeLessonPath } from './files.ts'
import type { VersionContentFile, VersionFile } from './model.ts'

/**
 * 수업 폴더 이름(루트 바로 아래 한 토막)을 확인한다.
 * @param root - 수업 루트.
 * @param folder - 폴더 이름.
 * @returns 폴더 절대 경로.
 * @throws {LiteracyClassroomError} `invalid_path` 한 토막이 아니거나 숨김 이름일 때.
 */
export function lessonFolderPath(root: string, folder: string): string {
  const name = normalizeLessonPath(folder)
  if (name === null || name.includes('/')) throw new LiteracyClassroomError('invalid_path', { path: folder })
  return join(root, name)
}

/**
 * 수업 폴더의 파일을 읽는다. 숨김 파일 · 폴더(`.`로 시작, 예: `.DS_Store`)는 계약상 올릴 수 없어 건너뛴다.
 * 받지 않는 확장자는 자료로 담아 {@link checkVersionFiles}가 `file_type_blocked`로 그 경로를 알리게 한다.
 * @param dir - 수업 폴더.
 * @returns 파일, 경로 순.
 */
export async function readVersionFolder(dir: string): Promise<VersionFile[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  const files: VersionFile[] = []
  for (const entry of entries) {
    const path = relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/')
    if (path.split('/').some(segment => segment.startsWith('.'))) continue
    if (entry.isSymbolicLink()) {
      throw new LiteracyClassroomError('invalid_path', { path })
    }
    if (!entry.isFile()) continue
    const data = await readFile(join(dir, path))
    const kind = lessonFileKind(path)
    files.push(kind?.kind === 'text'
      ? { path, kind: 'text', content: new TextDecoder().decode(data) }
      : { path, kind: 'blob', contentType: kind?.contentType ?? 'application/octet-stream', data })
  }
  return files.sort((a, b) => (a.path < b.path ? -1 : 1))
}

/**
 * 내려받은 파일을 폴더에 쓴다. 옆 임시 폴더에 다 쓴 뒤 원래 폴더를 지우고 이름을 바꾼다.
 * @param target - 둘 폴더 절대 경로.
 * @param files - 대조를 마친 파일.
 * @throws {LiteracyClassroomError} `invalid_path` 파일 경로가 경로 규칙에 맞지 않을 때(아무것도 쓰기 전에).
 */
export async function writeVersionFolder(target: string, files: readonly VersionContentFile[]): Promise<void> {
  for (const file of files) {
    if (normalizeLessonPath(file.path) !== file.path) throw new LiteracyClassroomError('invalid_path', { path: file.path })
  }
  const staging = `${target}.installing-${process.pid}-${Date.now()}`
  try {
    for (const file of files) {
      const path = join(staging, file.path)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, file.kind === 'text' ? file.content : file.data)
    }
    await mkdir(staging, { recursive: true })
    await rm(target, { recursive: true, force: true })
    await rename(staging, target)
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}
