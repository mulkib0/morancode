/**
 * 수업 폴더 하나를 디스크에서 읽어 `LessonFiles`로 만든다.
 * @module @morancode/literacy/bundle/read
 */

import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import type { LessonFiles } from './model.ts'
import { REQUIRED_FILES } from './parse.ts'

/** 꼭대기에서 내용까지 읽는 글 파일. */
const TOP_TEXT_FILES: readonly string[] = [...REQUIRED_FILES, 'tests.yml']

/**
 * 수업 폴더를 읽는다. 꼭대기의 수업 파일과 `activities/` 아래 파일은 내용까지, 나머지는 경로만 담는다.
 * 이름이 `.`으로 시작하는 파일과 폴더는 건너뛴다.
 * @param dir - 수업 폴더의 절대 경로.
 * @returns 묶음 상대 경로(`/` 구분)로 모은 파일.
 * @throws 폴더를 읽을 수 없을 때 `readdir`의 오류(`ENOENT`, `ENOTDIR` 등).
 */
export async function readLessonFiles(dir: string): Promise<LessonFiles> {
  const texts = new Map<string, string>()
  const others: string[] = []
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  for (const entry of entries) {
    const path = [...relativeSegments(dir, entry.parentPath), entry.name]
    if (path.some(segment => segment.startsWith('.'))) continue
    if (entry.isSymbolicLink()) {
      throw new Error(`lesson folder cannot contain symbolic links: ${path.join('/')}`)
    }
    if (!entry.isFile()) continue
    const filePath = path.join('/')
    if ((path.length === 1 && TOP_TEXT_FILES.includes(filePath)) || (path.length === 2 && path[0] === 'activities')) {
      texts.set(filePath, await readFile(join(entry.parentPath, entry.name), 'utf8'))
    } else {
      others.push(filePath)
    }
  }
  return { texts, others }
}

function relativeSegments(root: string, parent: string): string[] {
  return relative(root, parent).split(/[\\/]/).filter(segment => segment !== '')
}
