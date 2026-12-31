---
description: "MoRanCode AI 리터러시 반 서비스의 moran.school HTTP 제공자."
kind: "package-reference"
---

# @morancode/literacy-moran-school

MoRanCode AI 리터러시 반 서비스 `literacyClassroom`(Service Definition: `@morancode/literacy`의 `LiteracyClassroom`)의 moran.school 제공자다. Host 전용이고 앱 레이어 `moran.patch.yml`의 행 `moran-literacy-classroom`이 올린다.

## Summary

반 서비스 `literacyClassroom`의 moran.school 제공자다. 리터러시 API 계약을 계정 서비스의 `fetch`로 부르고, 응답을 검사해 정의 타입으로 바꾸며, 올리기 · 내려받기 자료를 크기와 sha256으로 확인한다.

## Table of Contents

- [하는 일](#하는-일)
- [인증 · 원점](#인증--원점)
- [오류](#오류)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## 하는 일

- moran 저장소의 리터러시 API 계약 `/api/cli/literacy/*`의 경로 24개 · 메서드 26개를 정의 메서드 25개로 감싼다. 버전 올리기는 `POST lessons/:id/versions` → 자료 PUT → `POST …/complete`를, 내려받기는 `GET versions/:id` → 자료 GET을 한 메서드로 묶는다.
- 응답은 zod로 꼴을 검사하고 정의 타입으로 바꾼다: id는 브랜드 타입, 영역 `engage` · `create` · `manage` · `design`은 `d1`~`d4`, 보는 범위 `submission`은 `submissions`. `src/wire.ts`는 계약 §9 타입을 글자 그대로 옮긴 것이고, `src/schemas.ts`의 각 스키마가 `z.ZodType<정의, wire>`라 계약 타입이 바뀌면 타입 검사가 어긋남을 잡는다.
- 버전을 올리기 전에 `GET me`의 `limits`로 파일 수 · 경로 · 확장자 · 형식 · 크기 · `lesson.yml`을 먼저 거른다(`checkVersionFiles`). 자료는 서버가 준 presigned 주소에 서명된 헤더를 그대로 붙여 `PUT`한다.
- 내려받은 글 · 자료는 신고된 크기 · sha256과 대조하고 다르면 `download_integrity`로 거절한다.
- 중계 · 실시간 보기 응답의 `nextPollMs`를 그대로 넘긴다. 주기는 소비자가 `pollClassroom`으로 따른다.

## 인증 · 원점

- API 요청은 계정 서비스 `moranAccount`(`@morancode/desktop-models`)의 `fetch`로만 보낸다. 토큰은 그 서비스가 `authorization` 헤더에만 싣고 이 패키지는 토큰을 보지 않는다. 로그인 없이 연 실행(`MORAN_DESKTOP_LOCAL=1`)에는 그 서비스가 없어 모든 메서드가 `signed_out`이다.
- 설정 `origin`(기본: `MORAN_PUBLIC_URL`이 http(s) 주소면 그 원점, 아니면 `https://www.moran.school` — Desktop 로그인 `getMoranPublicUrl`과 같은 규칙)은 응답이 와야 하는 원점이다. 응답의 `Response.url`이 다른 원점이면 `origin_mismatch`다. 요청 원점 자체는 로그인한 계정 파일의 `publicUrl`을 따른다.
- presigned 주소는 계정 토큰 없이 따로 보내는 `fetch`로 주고받는다. 생성자 셋째 인자로 바꿀 수 있고(시험) Loader는 전역 `fetch`를 쓴다.

```yaml
- id: moran-literacy-classroom
  name: '@morancode/literacy-moran-school'
  config:
    origin: 'http://localhost:3000'   # 생략하면 MORAN_PUBLIC_URL > https://www.moran.school
```

## 오류

실패는 `LiteracyClassroomError`(`HarnessError`)다. 서버 본문의 `error.code`가 계약 코드면 그 코드와 HTTP 상태를 그대로 싣고, 아니면 상태로 고른다(401 `invalid_token`, 404 `not_found`, 429 `rate_limited`, 5xx `server_error`, 그 밖 `invalid_response`). 서버 `message`는 읽지 않는다. 계정 서비스 실패는 `MORAN_SIGNED_OUT` → `signed_out`, `MORAN_ACCOUNT_CHANGED` → `account_changed`, `MORAN_NETWORK` → `network`로 옮기고, 취소(`AbortError`)와 그 밖의 실패는 그대로 던진다. 자료 저장소 실패는 `transfer_failed`, 서버 스위치가 꺼져 있으면 `literacy_disabled`(`readClassroomAvailability`는 `{ kind: 'disabled' }`)다. 오류 글 · 필드에는 토큰 · presigned 주소 · 서버 원문을 넣지 않는다.

## Model Experience

### Classroom provider calls

#### What the model sees

이 패키지는 모델 요청에 프롬프트 · 도구 · 세션 사건을 더하지 않는다. 반 서비스 결과 가운데 모델이 보는 것(선생님 힌트 등)은 소비자 `@morancode/literacy` 런타임이 자기 세션 사건으로 남긴다.

#### Token effect

없다. 제공자 호출은 모델 요청에 글을 더하지 않는다.

#### KV Cache effect

없다. 제공자 호출은 모델 요청 앞머리를 바꾸지 않는다.

## Known Limitations and Deferred Work

- 실제 moran.school 서버를 상대로는 시험하지 않았다. 시험은 로컬 제공자의 규칙 엔진을 계약 HTTP로 감싼 시험 서버(`tests/fake-server.ts`)로 같은 계약 표를 돌린다.
- 서버 `POST lessons`는 같은 이름이 있어도 늘 새 수업을 만든다. 같은 수업에 버전을 더하려면 소비자가 받은 `lessonId`를 다시 써야 한다.
- 버전 하나를 올릴 때마다 `GET me`를 한 번 더 부른다(한도를 늘 서버 값으로 거르기 위해서다).

### Dev Note

설계 결정과 까닭은 Agent Note [AI 리터러시 수업 플러그인](../../../.agents/notes/implemented/architecture/2026-12-02-ai-literacy-lesson-plugin.md)에 있다. 패키지 시험은 `tests/`에 있고, 실제 조립 시험은 `tests/composition.spec.ts`가 맡는다.
