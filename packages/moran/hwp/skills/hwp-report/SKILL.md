---
name: hwp-report
description: "문서 요약·인용, 표↔CSV 및 차트↔CSV 데이터 교환, PDF·HWPX·HWP5·Markdown 변환과 쪽 추출을 수행합니다."
---

# hwp-report — 보고서 분석 · 데이터 교환 · 변환

## 절차

1. 긴 문서를 분석할 때는 `hwp_inspect(mode: 'digest')`와 `hwp_inspect(mode: 'structure')`로 개요와 핵심 구간을 파악한 뒤 필요한 쪽만 `hwp_inspect(mode: 'text', page)`나 `search`로 읽으세요.
2. 표와 차트 조회/갱신(`hwp_convert`):
   - **표 인덱스는 0-기반**(`tableIndex: 0`이 첫 표): `table_to_csv`, `csv_to_table`
   - **차트 인덱스는 1-기반**(`chartIndex: 1`이 첫 차트): `chart_to_csv`, `csv_to_chart` (행/열 수나 라벨 변경 시 `structure: true`)
   - 갱신 전 원본을 보존하고 `verify: true` 결과를 확인하세요.
3. 형식 변환(`hwp_convert`):
   - `export_pdf`, `export_hwpx`, `convert_hwp5`, `export_markdown`, `extract_pages`(`fromPage`/`toPage`는 1-기반)
   - 참고: `export-hml`은 HML 원본 문서에서만 동작합니다.
4. 모든 출력 경로는 현재 작업 폴더 안의 상대 또는 절대 경로여야 합니다.
5. 수치 갱신 후 `hwp_verify(compareTo: '<원본>')`로 `ir-diff`와 표·차트 값 일치를 점검하세요.
