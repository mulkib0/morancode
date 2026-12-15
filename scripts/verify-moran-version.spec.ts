import { describe, expect, it } from 'vitest'
import { checkMoranVersion, isProductFile } from './verify-moran-version.ts'

const PRODUCT = 'packages/moran/world/src/client/Plaza.tsx'
const base = { files: [PRODUCT], before: ['a', 'b'], after: ['a', 'b'], messages: ['feat: 마을'] }

describe('verify-moran-version', () => {
  it('제품 코드를 바꾸고 줄을 더하지 않으면 실패한다', () => {
    expect(() => checkMoranVersion(base)).toThrow(/1\.0\.2 그대로[\s\S]*Plaza\.tsx/u)
  })

  it('맨 끝에 줄을 더하면 통과한다', () => {
    expect(checkMoranVersion({ ...base, after: ['a', 'b', 'c'] })).toContain('1.0.2 → 1.0.3')
  })

  it('제품 코드가 아니면 줄이 없어도 통과한다', () => {
    expect(checkMoranVersion({ ...base, files: ['README.md', '.github/workflows/ci.yml'] })).toContain('제품 코드 변경 없음')
  })

  it('까닭을 적은 커밋이 있으면 통과하고, 까닭이 비면 실패한다', () => {
    expect(checkMoranVersion({ ...base, messages: ['refactor: 정리\n\nVersion-Unchanged: 주석만 고침'] })).toContain('주석만 고침')
    expect(() => checkMoranVersion({ ...base, messages: ['refactor: 정리\n\nVersion-Unchanged:\n다음 줄'] })).toThrow()
  })

  it('이미 있는 줄을 지우거나 고치거나 순서를 바꾸면 줄이 늘어도 실패한다', () => {
    for (const after of [['a'], ['a', 'B', 'c'], ['b', 'a', 'c']]) {
      expect(() => checkMoranVersion({ ...base, after })).toThrow(/번째 줄이 바뀌었습니다/u)
    }
  })

  it('앱에 실리는 파일만 제품 코드로 본다', () => {
    for (const file of [
      PRODUCT, 'packages/moran/desktop-models/moran.patch.yml', 'packages/client/ui-chat/src/client/apply.ts',
      'packages/moran/world/locale/en.json', 'apps/desktop/src/main.ts', 'apps/desktop/installer/uninstall.nsh',
    ]) expect(isProductFile(file), file).toBe(true)
    for (const file of [
      'packages/moran/world/tests/map.client.spec.ts', 'packages/moran/world/README.md', 'scripts/run-gates.ts',
      'packages/test-support/agent-loop-testkit/src/model.ts', 'packages/moran/desktop-shell/src/client/app-version.ts',
      'pnpm-lock.yaml', 'package.json',
    ]) expect(isProductFile(file), file).toBe(false)
  })
})
