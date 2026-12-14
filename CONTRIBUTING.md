# 기여 안내

MoRanCode Desktop에 관심을 가져 주셔서 고맙습니다.

MoRanCode Desktop은 AI·융합교육 교사연구회 WOW!가 수업 도구로 만들고 쓰는 교육용 코딩 에이전트 하네스입니다. 연구회 교사들이 수업 일정에 맞춰 고치고 있어, 올려 주신 글에 바로 답하지 못할 때가 있습니다.

## 문제 알리기와 제안

[GitHub Issues](https://github.com/mulkib0/morancode-desktop/issues)에 올려 주세요. 아래를 적어 주시면 확인이 빨라집니다.

- 무엇을 했는지, 무엇을 기대했는지, 실제로 어떻게 됐는지
- 앱 버전과 운영체제(macOS · Windows)
- 다시 일으키는 순서. 화면 사진이 있으면 더 좋습니다.

학생 이름, 수업 자료, API 키처럼 다른 사람에게 보이면 안 되는 것은 글과 사진에 넣지 마세요.

## 코드 고치기

1. 큰 변경은 먼저 Issue로 방향을 이야기해 주세요. 수업에서 쓰는 흐름과 맞지 않으면 받지 못할 수 있습니다.
2. 준비와 실행은 [README의 실행](README.md#실행)을 따릅니다. Node.js 24.9 이상과 pnpm이 필요합니다.
3. MoRanCode가 더한 코드는 `packages/moran/*`와 `apps/desktop/`에 있습니다. 각 폴더의 README가 구조를 설명합니다.
4. 보내기 전에 [AGENTS.md](AGENTS.md)의 검증 명령을 돌려 주세요. 고친 곳과 닿은 테스트는 `pnpm exec vitest run <spec>`으로 좁혀 돌릴 수 있습니다.
5. 한 PR에는 한 가지 변경만 담습니다. 커밋 메시지와 PR 설명은 한국어로 쓰고, 무엇을 왜 바꿨는지와 돌린 검사를 적습니다.

### 이름 규칙

- 화면, 문서, 모델에 보이는 글에서 제품 이름은 **MoRanCode**(앱은 MoRanCode Desktop), 명령은 `morancode`입니다.
- 코드로 동작하는 이름은 바꾸지 않습니다. `@deepseek-ai/dsh-*` 패키지 이름, `package.json`의 `"dsh"` 키, `DSH_*` 환경 변수, 저장 키 `dsh.*`가 그렇습니다. 바꾸면 플러그인 설치와 이미 저장된 데이터가 깨집니다.

## 플러그인 만들기

앱은 [Cordis](https://github.com/cordiverse/cordis) 기반의 '모든 것이 플러그인' 구조입니다. 플러그인을 만드는 법은 [개발 안내](docs/user/develop/basic/index.md)에 있습니다(영어 · 중국어).

## 원본과 라이선스

MoRanCode Desktop은 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)를 포크했고, 2026-12-08부터 원본 변경을 따라 받지 않습니다. 원본 자체에 관한 제안은 원본 저장소에 올려 주세요.

보내 주신 기여는 이 저장소의 [MIT 라이선스](LICENSE)로 배포됩니다.
