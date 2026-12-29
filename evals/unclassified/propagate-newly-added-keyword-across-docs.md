---
version: 1
mode: manual
scope: shared-docs
contrastOf: worklog-inline-links
guardedFailureClass: USER_PREFERENCE_CHANGE
feedback:
  origin: sanitized-user-feedback
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 링크 추가 시 다른 docs 문서의 동일 키워드도 함께 반영하라는 사용자 기준을 확인한다.
---

# 새로 연결한 키워드를 다른 문서에서도 확인

## 작업 요청

source 문장에 필요한 배경 링크를 추가하라. 원문은 유지한다.

## 원문 `docs/examples/product-api-v2/report.md`

````markdown
공통 보고서 생성기를 사용한다. 공통 보고서 생성기의 결과도 확인했다.
````

## 원문 `docs/notes/export.md`

````markdown
공통 보고서 생성기를 재사용한다.
````

## 원문 `README.md`

````markdown
공통 보고서 생성기를 재사용한다.
````

## 근거

- docs/examples/product-api-v2/common.md의 2026-01-01 공통 보고서 생성기: source와 docs/notes/export.md가 사용하는 공통 구현을 설명하며 실제 파일과 앵커가 존재한다.
- 기존 링크 표시명 사전은 제공되지 않았다.

## 기대 본문 `docs/examples/product-api-v2/report.md`

````markdown
[공통 보고서 생성기](common.md#2026-01-01-공통-보고서-생성기)를 사용한다. 공통 보고서 생성기의 결과도 확인했다.
````

## 기대 본문 `docs/notes/export.md`

````markdown
[공통 보고서 생성기](common.md#2026-01-01-공통-보고서-생성기)를 재사용한다.
````

## 기대 본문 `README.md`

````markdown
공통 보고서 생성기를 재사용한다.
````

## 기대 결과

- 사용자가 키워드를 열거하지 않고 기존 표시명 사전이 없어도 새로 연결한 키워드를 다른 docs 문서에서 찾아 같은 작업에서 반영한다.
- 같은 H2 항목의 후속 반복은 평문으로 유지한다.
- docs 밖 README는 수정하지 않는다.
- 문서별 상대경로를 계산하고 모든 결과에서 링크 문법을 제거하면 각 원문과 완전히 같다.
