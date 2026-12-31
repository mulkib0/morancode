# @morancode/desktop-ko

MoRanCode의 웹 UI 한국어 언어팩이다. `ko` 언어를 영어 폴백으로 더하고, upstream 클라이언트 이름공간마다 한국어 사전을 하나씩 등록하며, 설정에 언어 선택이 없을 때 한 번 `ko`를 저장한다. 말투와 용어는 [GLOSSARY.md](GLOSSARY.md)를 따른다.

- 사전: `src/client/dicts/<이름공간>.json`, 등록 목록 `src/client/dicts/index.ts`(둘 다 `scripts/assemble.ts`가 만든다. 손으로 고치지 않는다).
- 문구 정본 대응: `scripts/copy-overrides.json`. 검토 뒤 손으로 고친 키: `scripts/fixes.json`(셸 사전은 `desktop-shell` 항목).
- 실험 번들: 교사가 켤 수 있는 음성 입력, 맞춤 추천, 컴퓨터 제어의 이름공간(`voice-input`, `actionCards`, `creationRecommendations`, `pluginRecommendations`, `cuaPermissions`)도 싣는다. upstream 번들이 `ko`를 등록하지 않아 겹치지 않고, 번들이 꺼져 있으면 쓰이지 않는다. 뽑는 폴더는 `scripts/lib.ts`의 `SCAN_ROOTS`다.
- 번역하지 않는 이름공간: 레이어가 끈 행의 것(`scripts/lib.ts`의 `SKIP_PACKAGES`). MoRan 패키지(`desktop-shell`, `desktop-model-picker`, `desktop-brand`)는 자기 `ko` 사전을 스스로 등록한다.
- 셸 사전(`apps/desktop/src/locale.ts`의 `MoRan: ko 사전` 표시 사이)도 이 패키지의 `scripts/shell.ts`가 쓴다.
- 홈 제목: 데스크톱 작업 창에서 `window.moran.account()`가 교사 이름을 주면 `conversation` 사전을 `hero.headline`만 "안녕하세요, {이름} 선생님"으로 바꿔 다시 등록한다(`src/client/greeting.ts`). 이름이 없거나 교사가 아니면, 브라우저에서는 사전의 "안녕하세요"다. 같은 이름공간·언어는 한 번만 등록되므로 그 사전을 가진 이 패키지가 맡는다.

## 다음 upstream 태그로 올릴 때

저장소 루트에서 차례로 돈다. 중간 산출물은 `MORAN_KO_WORK`(기본 `.review/orchestration/desktop-app/work/p2-ko`)에 쌓인다.

```sh
pnpm exec tsx packages/moran/desktop-ko/scripts/missing.ts            # ko에 없는 키 수(0이 목표)
pnpm exec tsx packages/moran/desktop-ko/scripts/extract.ts            # 영어 사전 다시 뽑기
pnpm exec tsx packages/moran/desktop-ko/scripts/translate.ts <ns…>    # 바뀐 이름공간만 Neon으로(--force는 다시 받기)
pnpm exec tsx packages/moran/desktop-ko/scripts/assemble.ts           # 정본·검토 수정을 덮어 사전 쓰기
pnpm exec tsx packages/moran/desktop-ko/scripts/validate.ts           # 키·자리표시자·영어 잔류·금지어·제품 이름·길이 검사(금지어·제품 이름이 남으면 실패)
pnpm exec tsx packages/moran/desktop-ko/scripts/shell.ts --prepare    # 셸: 정본이 덮지 않는 키 뽑기
pnpm exec tsx packages/moran/desktop-ko/scripts/translate.ts --in <WORK>/shell/en-rest.json --as desktop-shell --pkg desktop-shell
pnpm exec tsx packages/moran/desktop-ko/scripts/shell.ts              # 셸 ko 영역 다시 쓰기
```

`translate.ts`는 `command agy --model gemini-4-neon-medium --effort medium --mode plan`을 동시에 3개까지 부르고, 깨진 묶음은 세 번까지 다시 보낸다. 받은 묶음은 건너뛰므로 끊겨도 같은 명령으로 이어 돈다.

## Known Limitations and Deferred Work

- 사전 65개가 한 번들로 실린다. 언어가 `ko`가 아닐 때 늦게 불러오려면 클라이언트 번들러가 동적 import를 나눠 실어야 하는데 지금 클라이언트 번들은 한 덩어리다.
- `ui-directory-picker-browse`(13키)는 사전을 반복문으로 등록해 `extract`가 뽑지 못한다. 데스크톱은 운영체제 폴더 선택 창을 쓰므로 번역하지 않았다.
- 실험 번들 가운데 GitHub PR 검토(`forgePanel`, 425키), Live Share, 개발자 도구, 생각 번역, DeepSeek 대화 가져오기 화면은 아직 영어다.
