---
description: "MoRanCode AI 리터러시 반 서비스의 로컬(파일) 제공자."
kind: "package-reference"
---

# @morancode/literacy-local

MoRanCode AI 리터러시 반 서비스 `literacyClassroom`(Service Definition: `@morancode/literacy`의 `LiteracyClassroom`)의 로컬 제공자다. Host 전용. moran.school 서버 대신 한 컴퓨터 안의 파일로 같은 계약을 구현한다. 개발 · 시험 · keyless 스냅숏, 그리고 서버 없이 선생님 → 학생 흐름을 끝까지 돌려 볼 때 쓴다.

## Summary

반 서비스 `literacyClassroom`의 로컬 제공자다. moran.school 서버 대신 한 폴더의 상태 파일로 같은 계약을 따르며, 개발 overlay와 시험에서 선생님 · 학생 실행이 같은 루트를 함께 쓴다.

## Table of Contents

- [하는 일](#하는-일)
- [이 실행의 사람](#이-실행의-사람)
- [고르는 법](#고르는-법)
- [설정](#설정)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## 하는 일

- 루트에 `state.json`(서버 표에 해당하는 상태)과 `blobs/<sha256>`(자료 묶음 사본)을 둔다. 선생님 실행과 학생 실행이 같은 루트를 함께 쓴다. 바꾸기는 잠금 폴더 `state.lock` 안에서 읽고 → 고치고 → 임시 파일을 이름 바꿔 넣는다. 잠금은 `lockTimeoutMs`까지 기다리고(넘으면 `backend_unavailable`), 그보다 오래된 잠금은 끝나지 못한 실행의 것으로 보고 지운다.
- 규칙(`src/store.ts`)은 서버 계약과 같다: 역할 · 소유 권한, 버전 이름(`1.0` → minor · major), 수업 코드(`XXX-XXX`, 살아 있는 배포 사이 유일, 대소문자 · 하이픈 · 공백 무시), 코드 등록 10분 10번, 열림 · 닫힘, 같은 `clientSessionId`면 같은 대화, 보는 범위별 사건 받기, `clientEventId` 한 번만 쌓기, 지시 커서, 반 전체 적용 접기와 서울 자정 끝, 실시간 보기의 최근 20분 알림, 메시지 쪽(50개), 제출 다시 내기 · 검토 뒤 거절, 돌아보기 집계, 나눔 · 다시 나누기 · 가져오기 · 거두기. 실패는 서버와 같은 코드와 HTTP 상태다(`CLASSROOM_ERROR_STATUS`).
- 한 루트는 한 학교 · 한 반이다. 선생님은 모두 그 반을 맡고, 학생은 처음 부를 때 그 반에 든다(출석 번호는 들어온 차례).
- 같은 계약 표(`tests/contract.ts`)를 이 제공자와 moran.school 제공자에 돌려 두 제공자가 같은 답을 내는지 본다.

## 이 실행의 사람

설정 `actor` > moran.school 계정(`moranAccount`의 `current()`, id는 `userId` 또는 `user:<아이디>`) > `moran-literacy` 행의 `roleOverride`로 만든 로컬 사용자(`local-teacher` · `local-student`) 순서다. 계정을 쓸 때도 `roleOverride`가 있으면 역할은 그것을 따른다. 셋 다 없으면 `signed_out`이다.

## 고르는 법

앱 레이어는 moran.school 제공자(행 `moran-literacy-classroom`)를 올린다. 이 패키지의 개발 overlay `dev.patch.yml`을 덧대면 그 행을 끄고 이 제공자(행 `moran-literacy-local`)를 올린다.

```sh
MORAN_LITERACY_LOCAL_ROOT=/tmp/literacy-class \
  pnpm dsh web --patch packages/moran/desktop-models/moran.patch.yml --patch packages/moran/literacy-local/dev.patch.yml
```

선생님 · 학생 두 실행을 띄울 때는 같은 `MORAN_LITERACY_LOCAL_ROOT`를 주고, 역할은 각 실행의 작업 레이어에서 `moran-literacy` 행의 `roleOverride`(또는 이 행의 `actor`)로 가른다. 루트를 비우면 `<DSH_HOME>/literacy-local`이다.

## 설정

| 칸 | 기본값 | 뜻 |
| --- | --- | --- |
| `root` | `<DSH_HOME>/literacy-local` | 반 상태 루트(절대 경로) |
| `actor` | 없음 | `{ id, name, role }`. 이 실행의 사람을 고정한다(개발 · 시험) |
| `organizationName` · `classroomName` | `로컬 학교` · `로컬 반` | 새 루트를 만들 때의 이름 |
| `studentPollMs` · `teacherPollMs` | 5000 · 3000 | 응답 `nextPollMs`(서버 기본값과 같다) |
| `joinUrlBase` | `https://www.moran.school/literacy/join` | 배포 `joinUrl` 앞부분 |
| `lockTimeoutMs` | 5000 | 상태 잠금 대기 상한 |

## Model Experience

### Classroom provider calls

#### What the model sees

이 패키지는 모델 요청에 프롬프트 · 도구 · 세션 사건을 더하지 않는다. 반 서비스 결과 가운데 모델이 보는 것(선생님 힌트 등)은 소비자 `@morancode/literacy` 런타임이 자기 세션 사건으로 남긴다.

#### Token effect

없다. 제공자 호출은 모델 요청에 글을 더하지 않는다.

#### KV Cache effect

없다. 제공자 호출은 모델 요청 앞머리를 바꾸지 않는다.

## Known Limitations and Deferred Work

- 상태는 JSON 한 파일이라 사건 · 지시가 쌓일수록 바꿀 때마다 파일 전체를 다시 쓴다. 한 반 수업 몇 번을 돌려 보는 규모를 위한 것이다.
- 자료 사본(`blobs/`)과 지난 사건은 지우지 않는다. 루트를 지우면 처음부터다.
- 반은 루트마다 하나라 여러 반 배포 · 반별 지시 화면은 반 하나로만 시험할 수 있다. 출석 번호는 들어온 차례다.
- 버전은 올리는 즉시 확정된다(서버의 `uploading` · `upload_missing` · `version_expired` 단계가 없다).

### Dev Note

설계 결정과 까닭은 Agent Note [AI 리터러시 수업 플러그인](../../../.agents/notes/implemented/architecture/2026-12-02-ai-literacy-lesson-plugin.md)에 있다. 패키지 시험은 `tests/`에 있고, 실제 조립 시험은 `tests/composition.spec.ts`가 맡는다.
