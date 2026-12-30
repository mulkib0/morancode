---
name: hwp-author
description: "서식 프리셋 복제, 개요(scaffold) JSON 문서 생성, PDF 가져오기, 문자/문단 서식·수식·각주·머리말/꼬리말 편집을 수행합니다."
---

# hwp-author — 신규 문서 작성 · 서식 · PDF 가져오기

## 절차

1. 기관·학교 양식에 맞출 때는 먼저 `hwp_preset(action: 'list')`으로 사용 가능한 서식을 조회하고(작업 폴더 → 프로필 → 내장 순), `hwp_preset(action: 'get', id)`로 입력 슬롯 스키마를 확인합니다.
2. 새 문서를 만드는 세 가지 경로(`hwp_create`):
   - `source: 'preset'`: 서식 복제 + 선택적 `fill_fields`/`set_cell`/`replace_text`/`set_checkbox` 데이터 바인딩
   - `source: 'scaffold'`: 제목과 `blocks`(`heading`, `paragraph`, `table` with `rows`) 명세로 HWPX/HWP5 생성 (`version: "1"`은 호스트가 자동 주입)
   - `source: 'pdf'`: PDF 전체 또는 선택 쪽(`sourcePages`)을 편집 가능한 HWPX/HWP5로 가져오기
3. 수식(`insert_equation`), 각주/미주(`insert_footnote`/`insert_endnote`), 머리말/꼬리말(`insert_header_footer`, `insert_header_footer_text`), 글자/문단 서식(`apply_char_format`, `apply_para_format`), 표 추가(`insert_table`, `set_column_widths`)는 `hwp_edit` 연산 배열로 적용합니다.
4. 사용자가 기존 `.hwp`/`.hwpx` 파일을 재사용 양식으로 등록하고 싶어하면 `hwp_preset(action: 'register_from_file', ...)`를 사용합니다.
5. 완료 후 `hwp_verify`와 `hwp_render`로 쪽수·레이아웃 이상 여부를 점검합니다.
