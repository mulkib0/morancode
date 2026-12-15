# @morancode/desktop-model-picker

MoRanCode Desktop 대화 입력창의 모델 선택기(41번 '다섯 모두')다. 레이어가 끈 upstream `ui-model-selection` 행 대신 `conversation.input.model` 칸을 맡고, 같은 자식 칸 `.label`·`.options`를 선언하며, `/model` 명령을 등록한다.

- 닫힌 알약: 하프톤 공 + 모델 이름 + 단계 마침표. 열린 판: 폭 304, 머리 92(점 글자 이름·하프톤 구·빛망울), 그 아래 이름 줄(합성어 마디에 가운뎃점, 끝에 단계 마침표).
- 단계 색(`--moran-tier-1`~`4`, `desktop-theme`이 내보낸다)과 마침표 크기는 카탈로그 목록에서의 자리로 고른다(`src/client/tier.ts`). 모델 개수를 가정하지 않는다. `desktop-models`가 `ultrafast, superfast, basic, deep, superdeep` 가운데 계정이 받은 것을 이 순서로 준다(사용자 결정 2026-11-30, `superfast`는 2026-12-15). 넷이면 단계 1~4가 자리마다 하나씩 맞고, 그 밖의 개수면 양 끝을 1과 4로 두고 사이를 고르게 나눈다. 단계는 MoRan 프로바이더(`moran`)의 모델에만 붙는다.
- 프로바이더 묶음: 설정의 모델 탭에서 API 키로 더한 프로바이더(`llm-pi-ai`)의 모델은 같은 카탈로그로 와서 MoRan 뒤에 단계 없는 줄로 놓인다. 모델이 있는 프로바이더가 둘 이상이면 묶음마다 프로바이더 이름을 제목으로 달고(MoRan이 맨 앞), 하나뿐이면 제목이 없다. 로그인 없이 연 실행(`MORAN_DESKTOP_LOCAL=1`, `moran-models` 행이 꺼짐)에는 MoRan 묶음이 없다. `/model` 명령 목록도 프로바이더별로 묶인다.
- 검색: 다른 프로바이더의 모델이 있고 줄이 넷을 넘으면 목록 위에 검색칸이 생긴다. 대소문자와 앞뒤 공백을 무시하고, 묶음 안에서 앞에서부터 맞는 줄·이어진 글자로 맞는 줄·떨어진 글자로 맞는 줄 순서로 놓으며, 줄이 남지 않은 묶음은 숨긴다(`src/client/rows.ts`의 `filterView`). MoRan 모델만 있는 판에는 검색칸이 없다.
- 모델 제공자 추가(`src/client/provider-settings.ts`): 설정에 모델 탭(`settings.section` id `models`)이 등록돼 있을 때만 보인다. 모델이 하나도 없으면 알약이 '모델 제공자 추가'가 되어 모델 탭을 열고, 모델이 있으면 목록 아래 같은 이름의 줄이 연다. `/model` 목록은 모델이 없을 때 같은 줄 하나를 보인다.
- 모델 탭을 여는 길: `moran-model-picker/open-settings`(bail) 이벤트를 `'models'`와 함께 보내고, 들은 쪽이 `true`를 돌려주면 끝이다. `settings.launcher`를 맡은 플러그인(`desktop-shell`)이 이 이벤트에 `openSettings(section)`으로 답하면 어느 화면에서든 열린다. 들은 쪽이 없으면 이 패키지가 `settings.onboarding`에 넣은 단계(`moran-model-providers`, 아무것도 그리지 않는다)가 받은 `openSection`으로 연다. 그 단계는 주 화면이 빈 대화일 때만 설정 틀이 올린다. 둘 다 없으면 판 안에 "설정의 모델 탭에서 모델 제공자를 추가하세요."를 보인다.
- 로그인 없이 연 실행의 첫 안내: Desktop 다리 `window.moran`이 있고 `account()`가 `null`이며 카탈로그에 모델도 불러오지 못한 프로바이더도 없으면, 페이지를 연 뒤 한 번 모델 탭을 연다. 브라우저(다리 없음)와 로그인한 실행에서는 열지 않는다.
- 지금 모델은 대화의 `modelSelection` 투영이고, 기록이 없으면 카탈로그 `default`다. 빈 질의의 명령 메뉴는 `commandUi.showCurrent`로 `/model` 줄에 그 모델 이름과 단계 색 점(`--moran-tier-1`~`4`, 단계 없는 프로바이더 모델은 점 없음)을 보인다. 카탈로그는 Host 세대마다 한 벌(`src/client/catalog.ts`)이고 `llm/models-updated` 등 upstream과 같은 신호(`src/client/seat.ts`)에 다시 읽는다.
- 글꼴은 CSS 변수 `--moran-picker-font` 하나로 바꾼다. 사용자 결정(2026-12-01): Fredoka Light. `desktop-theme`이 `'Fredoka', var(--dsw-font-family)`로 내보내 영문은 Fredoka, 한글은 앱 글꼴(KoPub)로 그린다. 변수가 없으면 앱 글꼴이다.
- 점 그림 계산은 리브랜딩 시트 `template.html`의 `led`·`ball`·`paintPicker`를 옮긴 `src/client/dots.ts`다.

- 선생님이 모델을 정한 대화(`modelSelection` 투영의 `locked`): 알약에 자물쇠를 달고 `title`을 "선생님이 정했어요"로 하며 판을 열지 않는다. `/model` 목록에는 잠긴 모델만 남기고 '모델 제공자 추가' 줄을 내지 않는다. Host가 다른 모델을 `session/model-locked`로 거부하므로 화면 쪽은 보여 주기만 한다.

## Model Experience

모델 요청에 닿는 것은 없다. 고른 모델은 upstream과 같은 `session/selectModel`로 Host에 기록된다.

## Known Limitations and Deferred Work

- 모델 설명(`description`)은 알약 `title`과 `/model` 목록에만 보인다. 판의 이름 줄은 시안대로 이름만 그린다.
- MoRan 모델만 있는 판에는 검색칸이 없다(시안에 없고 MoRan 모델은 여섯 개 아래). 글자를 치면 그 글자로 시작하는 줄로 옮긴다. 검색칸이 있는 판에서는 글자가 검색어가 된다.
- `moran-model-picker/open-settings`를 듣는 플러그인이 없으면, 대화가 열려 있는 화면에서는 '모델 제공자 추가'가 모델 탭을 열지 못하고 안내 문구만 보인다(빈 대화 화면과 첫 안내는 온보딩 단계로 열린다).
- 다른 프로바이더의 모델은 단계 색과 머리의 하프톤 구 단계 없이 이름만 그린다.
- 잠긴 대화에서는 판을 열지 않으므로 추론 강도도 알약에서 바꾸지 못한다(Host는 잠긴 모델의 강도 변경을 받는다).
