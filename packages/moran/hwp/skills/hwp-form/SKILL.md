---
name: hwp-form
description: "행정서식·가정통신문·기안문·신청서의 누름틀, 표 셀, 체크박스, 직인/서명 이미지 삽입 및 CSV·엑셀 일괄 생성을 수행합니다."
---

# hwp-form — 행정서식 · 누름틀 · 일괄 생성

## 절차

1. `hwp_inspect(mode: 'fields')`와 `hwp_inspect(mode: 'tables')`로 누름틀 이름(동명 필드는 `이름[순번]` 0-기반), 표 좌표(0-기반), 병합 범위, `sha256` 지문을 확인합니다.
2. `hwp_plan_edit`에 `inputSha256`과 `dryRun: true`를 넣어 선검증합니다.
   - `fill_fields`: 누름틀 채우기
   - `replace_text`: 문자열 치환 (0건 일치는 오류로 거부됨)
   - `set_cell`: 병합 앵커 셀에만 기록 (병합으로 덮인 셀은 안내된 앵커 좌표 사용)
   - `set_checkbox`: 0-기반 `□` 순번을 `☑`로 체크
   - `repeat_and_fill_table_rows`, `repeat_and_fill_paragraph_block`, `fill_template`, `import_paragraph_block`은 `steps` 길이 1의 단독 step으로 호출합니다.
3. 선검증 통과 후 `dryRun: false`, `verify: true`로 적용합니다.
4. 직인·서명 이미지 삽입이나 행/열 추가·병합 등 구조 변경은 `hwp_edit`를 사용합니다.
   - `insert_image`: 페이지 좌표(`page`, `x`, `y` HWPUNIT)로 도장·서명 삽입
   - `insert_picture`: 문단 또는 표 셀 안에 그림 삽입
   - `replace_image`: 기존 그림 삭제 후 새 그림 삽입으로 처리
5. CSV·JSONL·엑셀(`.xlsx`) 명단 기반 대량 생성은 `hwp_create(source: 'batch', ...)`를 사용합니다. 먼저 `dryRun: true`로 행별 채움 가능 여부를 확인하고 작업 폴더 내 출력 디렉터리로 일괄 생성하세요.
6. 완료 후 `hwp_verify`와 `hwp_render`로 결과를 확인하고 `present`로 최종 파일을 전달합니다.
