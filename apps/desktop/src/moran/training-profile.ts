/** 연수 참여자가 직접 적는 정보. 연수 이름과 서버가 부여한 계정 아이디는 바꾸지 않는다. */
export interface TrainingProfile {
  readonly affiliation: string
  readonly name: string
}

/** 소속 입력 한도. */
export const AFFILIATION_LIMIT = 80
/** 성명 입력 한도. */
export const NAME_LIMIT = 32

function field(value: unknown, limit: number): string | undefined {
  if (typeof value !== 'string' || value.length > limit || /[\r\n\t]/u.test(value)) return undefined
  return value.trim() || undefined
}

/**
 * 환영 창과 작업 창에서 온 소속·성명을 검사한다. 다른 필드는 복사하지 않는다.
 * @param value - 입력한 프로필.
 * @returns 두 칸 모두 유효하면 앞뒤 공백을 뺀 프로필.
 */
export function trainingProfile(value: unknown): TrainingProfile | undefined {
  if (typeof value !== 'object' || value === null || !('affiliation' in value) || !('name' in value)) return undefined
  const affiliation = field(value.affiliation, AFFILIATION_LIMIT)
  const name = field(value.name, NAME_LIMIT)
  return affiliation && name ? { affiliation, name } : undefined
}
