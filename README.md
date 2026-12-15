# MoRanCode Desktop

MoRanCode는 교실에서 쓰는 **교육용 코딩 에이전트 하네스**다. 학생이 AI 산출물을 그대로 받아쓰는 '딸깍'에서 멈추지 않고, AI 답을 근거로 검증하고 검증 도구를 직접 만들도록 가드레일을 두른다.

2026년 AI·융합교육 교사연구회 **WOW!** 의 연구 「'딸깍'을 넘어 원리와 검증으로: DMLVB/교육용 하네스 기반 교과연계 AI 역량 교육」(생명과학·수학·국어를 잇는 10차시 원리 탐구와 코딩 에이전트를 활용한 메타인지 스캐폴딩)에서 수업 도구로 만들고 썼다.

- 연구책임자: 최훈식(와우고등학교)
- 참여연구원: 김태영(보평고), 홍창욱(경기북과학고), 임혜진(기흥고)

## 왜 만들었나

제약 없는 생성형 AI는 학생에게 설명 깊이의 착각(IOED)을 남긴다. 고교 현장실험(Bastani et al., 2025)에서 가드레일 없이 AI를 쓴 학생은 AI 없이 치른 시험 성적이 17% 떨어졌고, 교육용 가드레일을 둔 AI는 학습 역량을 지켰다.

그래서 MoRanCode는 AI가 대신 답해 주는 도구가 아니라, 학생이 AI의 답을 쪼개 확인하고 무엇을 요청했는지 기록하며 도구를 만들게 하는 하네스로 설계했다.

## DMLVB 수업 흐름에서 맡는 자리

연구는 생명과학·수학·국어를 '데이터화–모델링–학습–검증–만들기' 다섯 단계(10차시)로 잇는다. MoRanCode는 뒤의 두 단계를 맡는다.

| 단계 | 차시 | 하는 일 | 도구 |
|---|---|---|---|
| D 데이터화 · M 모델링 · L 학습 | 1~6 | 원리를 직접 조작하며 산출물 만들기 | Google Colab |
| V 검증 | 7~10 | AI 환각 7대 유형을 블라인드로 검증 | MoRanCode |
| B 만들기 | 7~10 | 하네스로 검증 도구를 만들고 성찰 | MoRanCode |

## 수업에서 MoRanCode로 하는 일

- **환각 블라인드 검증**: 상호작용 로그로 AI 답변을 최소 주장 단위로 나누고, 블라인드 지문을 1차 자료와 대조해 '신뢰 가능 · 오류 있음 · 확인 불가 · 추가 검증 필요'로 판정한다. 유창성 편향과 형식적 권위 효과도 함께 돌아본다.
- **하네스 기반 도구 만들기**: 과제 패키지(AGENTS.md, 교육 스킬 3종, 작업 폴더 쓰기)를 따라
  1. 인터뷰(grill-me-prd)로 PRD.md를 확정한다. 승인 전에는 코드를 쓰지 않는다.
  2. 단계별로 구현하고 코드를 자연어로 해설한다.
  3. 정상 · 환각 · 불확실 · 긴 입력 · 빈 입력 · 출처 없음, 6종 엣지 케이스로 교차 테스트한다.
- **무설치 웹 시뮬레이션**: 수업용 HTML/JS 시뮬레이션을 만든다. 화면의 모든 수치는 SymPy로 검산하고 교사가 마지막으로 검토한 뒤 반영한다.
- **사고 궤적 평가**: 학생은 'AI에게 한 요청'과 오류를 고친 과정을 기록한다. 실행 흐름 로그, 실패 분석 일지, 사후 개념도와 성찰문을 모아 과정중심 평가로 되돌려 준다.

## 앱이 갖춘 것

DeepSeek Harness 데스크톱 앱 위에 MoRanCode 패키지(`packages/moran/*`)를 얹었다.

| 패키지 | 하는 일 |
|---|---|
| `@morancode/literacy` | 'AI 리터러시' 칸. 선생님은 수업 파일 묶음(YAML · Markdown · HTML)으로 수업을 만들고 점검 · 배포 · 실시간 보기 · 검토를 하고, 학생은 잠긴 수업 대화에서 활동하고 제출한다 |
| `@morancode/literacy-moran-school` | moran.school 계정으로 반에 수업을 배포하고 제출을 받는다 |
| `@morancode/literacy-local` | 서버 없이 한 컴퓨터 안에서 선생님 → 학생 흐름을 돌린다 |
| `@morancode/desktop-models` | MoRan 게이트웨이 모델(ultrafast · superfast · basic · deep · superdeep)과 계정, 앱 설정 레이어 |
| `@morancode/desktop-model-picker` | 입력창의 모델 선택기 |
| `@morancode/desktop-ko` | 한국어 화면 |
| `@morancode/desktop-shell`, `desktop-brand`, `desktop-theme` | 사이드바, 브랜드, 테마와 글꼴 |

앱이 설치하는 터미널 명령 `morancode`는 플러그인 관리(`plugin`)만 한다.

## 현장 적용과 산출물

- 경기북과학고, 와우고, 보평고, 기흥고의 과학고 · 일반고 실수업에 적용했다(M/L 심화 99명, D/M/B 통합 70명, 국어 · 생명과학 연계 수업).
- MoRanCode로 수업용 웹앱 '훈's 기하AI'(학생 계정 로그인, 기하 탐구 · 퍼셉트론 랩실 · 갤러리 · 탐구 보고서 · 설문조사 · 놀이터)를 만들어 운영했다.
- 10차시 수업 PPT 4종, Colab 통합실습, MoRanCode 오픈소스 패키지를 만들었다.
- SymPy로 전 수치를 검산한 웹 시뮬레이션(MNIST 시험 정확도 94.6%), Colab 실측 결과, MoRanCode 실행 로그로 하네스와 가드레일이 작동함을 확인했다.

앞으로 학교급 · 시수별 모듈(6/10/18/24차시), Colab 실습 노트북, MoRanCode 매뉴얼, 연수 영상과 메타인지 가이드북을 에듀넷 티클리어 · DoRms 등에 올리고, 공개수업과 연구회 연계 직무연수에서 쓴다. 복잡한 개발 환경과 비싼 크레딧 없이 일반고와 정보 교육 소외 학교의 정규 단원, 고교학점제 탐구 과목에 바로 쓰는 것이 목표다.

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
