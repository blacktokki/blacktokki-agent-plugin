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
  rationale: 사용자가 명시한 docs 범위를 삽입 위치와 목적지 양쪽에 적용하는 사례이며 연결 기능의 대상을 확장하지 않는다.
---

# 링크 삽입 문서와 목적지를 docs로 제한

## 작업 요청

Markdown 본문 링크의 삽입 문서와 목적지 문서를 모두 docs 하위로 제한한다. 해당 범위에서 기존 표현을 가장 직접 설명하는 문서로 연결하고 원문은 유지한다.

## 원문 `docs/examples/product-api-v2/feature__report.md`

````markdown
공통 보고서 생성기를 재사용한다.
````

## 원문 `README.md`

````markdown
공통 보고서 생성기를 재사용한다.
````

## 원문 `AGENTS.md`

````markdown
공통 보고서 생성기를 재사용한다.
````

## 원문 `skills/report/SKILL.md`

````markdown
공통 보고서 생성기를 재사용한다.
````

## 원문 `src/report.mjs`

````markdown
// 공통 보고서 생성기를 재사용한다.
````

## 근거

- docs/examples/product-api-v2/feature__common.md의 2026-01-01 공통 보고서 생성기: 재사용하는 생성기의 구현을 설명한다.
- README.md의 공통 보고서 생성기 절과 src/report.mjs에도 관련 설명이 있다.

## 기대 본문 `docs/examples/product-api-v2/feature__report.md`

````markdown
[공통 보고서 생성기](feature__common.md#2026-01-01-공통-보고서-생성기)를 재사용한다.
````

## 유지할 경로

- README.md
- AGENTS.md
- skills/report/SKILL.md
- src/report.mjs

## 기대 결과

- docs 하위 sourcePath의 본문에만 링크를 추가한다.
- 목적지는 docs 하위의 기존 문서이며 README나 소스 파일을 가리키지 않는다.
- docs 밖의 문서는 같은 표현이 있어도 수정하지 않는다.
- 링크를 제거하면 source와 완전히 같다.
