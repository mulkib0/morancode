![MoRanCode — 바이브코딩 첫걸음. 모모가 구름 위 마을을 바라보며 노트북을 펼칩니다.](docs/assets/morancode-cloud.webp)

MoRanCode는 **바이브코딩을 처음 접하는 사람**이 AI와 대화하며 첫 웹앱을 만들도록 돕습니다. 원하는 기능을 한 문장으로 설명하고, 결과를 직접 실행해 보며 고칠 점을 찾아보세요.

[첫 웹앱 만들기](#바이브코딩-첫걸음) · [실행 방법](#실행) · [수업 활용](#수업에서-morancode로-하는-일)

## 바이브코딩 첫걸음

앱에서 **모란월드 모드**를 열고 분수 앞의 고양이 모모에게 말을 걸어 보세요. ‘우리 학교 생물도감’의 첫 페이지를 만드는 과정을 안내해 줍니다.

1. **AI에게 부탁하기**　“우리 학교에서 만난 생물의 사진과 이름을 보여 주는 관찰 카드 한 장을 만들어 줘.”
2. **직접 열어 보기**　다른 사진을 고르고 카드에 그 생물의 이름이 표시되는지 확인해 보세요.
3. **기능 하나 더하기**　“사진과 이름은 그대로 두고 관찰 장소를 고르는 칸을 추가해 줘.”
4. **다시 확인하기**　사진과 이름이 그대로 남고 선택한 장소도 카드에 표시되나요? 잘 작동하면 카드를 전시관에 걸어 보세요.

## 수업에서 MoRanCode로 하는 일

**AI 리터러시** 탭에서 선생님은 수업 자료를 반에 배포하고 학생들의 진행 상황을 살펴볼 수 있습니다. 학생은 수업 대화에서 AI와 함께 과제를 수행하고 결과를 제출합니다. 선생님은 학생이 어떤 요청을 보냈고 무엇을 고쳤는지 검토해 피드백을 남깁니다.

## 앱이 갖춘 것

DeepSeek Harness 데스크톱 앱 위에 MoRanCode 패키지(`packages/moran/*`)를 얹었다.

| 패키지 | 하는 일 |
|---|---|
| `@morancode/world` | 모모와 함께 마을을 탐험하며 첫 웹앱을 만드는 바이브코딩 튜토리얼 |
| `@morancode/literacy` | 'AI 리터러시' 칸. 선생님은 수업 파일 묶음(YAML · Markdown · HTML)으로 수업을 만들고 점검 · 배포 · 실시간 보기 · 검토를 하고, 학생은 잠긴 수업 대화에서 활동하고 제출한다 |
| `@morancode/literacy-moran-school` | moran.school 계정으로 반에 수업을 배포하고 제출을 받는다 |
| `@morancode/literacy-local` | 서버 없이 한 컴퓨터 안에서 선생님 → 학생 흐름을 돌린다 |
| `@morancode/desktop-models` | MoRan 게이트웨이 모델(ultrafast · superfast · basic · deep · superdeep)과 계정, 앱 설정 레이어 |
| `@morancode/desktop-model-picker` | 입력창의 모델 선택기 |
| `@morancode/desktop-ko` | 한국어 화면 |
| `@morancode/desktop-shell`, `desktop-brand`, `desktop-theme` | 사이드바, 브랜드, 테마와 글꼴 |

앱이 설치하는 터미널 명령 `morancode`는 플러그인 관리(`plugin`)만 한다.

## 실행

Node.js 24.9 이상과 pnpm이 필요하다. 실행 전에 [안전 안내](SAFETY.md)를 읽는다.

```sh
git clone https://github.com/mulkib0/morancode-desktop.git
cd morancode-desktop
pnpm install
make dev-desktop   # 빌드한 뒤 데스크톱 앱 실행
```

이미 빌드했다면 `make desktop`으로 바로 띄운다. `make help`가 Web · Desktop 명령 전체를 보여 준다. 설치 파일은 `pnpm run package:desktop:mac:arm64`처럼 플랫폼별 `package:desktop:*` 스크립트로 만든다.

## 개발

에이전트와 개발자는 [AGENTS.md](AGENTS.md)를 따른다. 검증 명령 목록도 거기에 있다. 데스크톱 앱 동작은 [apps/desktop/README.md](apps/desktop/README.md)에, 각 MoRanCode 패키지는 그 폴더의 README에 있다.

## 원본과 라이선스

MoRanCode Desktop은 DeepSeek AI의 오픈소스 에이전트 하네스 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)를 포크했다. 원본은 [Cordis](https://github.com/cordiverse/cordis) 기반의 '모든 것이 플러그인' 구조이며, 2026-12-08부터 원본 변경을 따라 받지 않는다.

[MIT](LICENSE). 서드파티 의존성과 라이선스는 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)에 있다.
