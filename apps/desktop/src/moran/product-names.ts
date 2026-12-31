/**
 * 진단·로그·시작 실패 대화상자에 보이는 제품 이름. Host와 morancode 명령은 이 환경 변수로 같은 이름을 받는다
 * (`@deepseek-ai/dsh-app-boot`의 `product-names.ts`). 값은 `scripts/moran-app.mjs`와 같아야 한다(`tests/moran-cli.spec.ts`가 맞춰 본다).
 */

import { MORAN_COMMAND_NAME } from './command-name.ts'

/** 앱 이름. */
export const MORAN_PRODUCT_NAME = 'MoRanCode'

/** 진단 문장에 쓰는 짧은 이름. */
export const MORAN_SHORT_NAME = 'MoRanCode'

/** upstream 진단 문구의 명령·제품 이름을 바꾸는 환경 변수. */
export const MORAN_NAME_ENVIRONMENT = {
  DSH_COMMAND_NAME: MORAN_COMMAND_NAME,
  DSH_PRODUCT_NAME: MORAN_PRODUCT_NAME,
} as const
