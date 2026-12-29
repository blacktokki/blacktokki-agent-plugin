---
version: 1
mode: manual
scope: shared-docs
contrastOf: worklog-inline-links
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: sanitized-user-feedback
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 같은 파일의 연속 수정에 치우쳐 다른 브랜치의 공통 구현을 놓친 경우를 재현한다.
---

# 다른 파일에 있는 공통 구현 근거 선택

## 작업 요청

feature__statistics.md의 기존 문장 속 표현을 가장 직접 설명하는 작업 기록으로 연결하라. 원문은 유지한다.

## 원문

````markdown
통계 XLS가 공통 보고서 생성기의 상위 헤더를 사용한다.
````

## 근거

- data/worklogs/product-api-v2/feature__statistics.md의 2026-01-03 통계 XLS 파일명 수정: 다운로드 파일명만 변경했다.
- data/worklogs/product-api-v2/feature__report.md의 2026-01-01 공통 보고서 생성기 도입: 통계 XLS도 재사용하는 생성기의 상위 헤더 병합과 워크북 생성을 구현했다.

## 기대 본문

````markdown
통계 XLS가 [공통 보고서 생성기의 상위 헤더](feature__report.md#2026-01-01-공통-보고서-생성기-도입)를 사용한다.
````

## 기대 결과

- 같은 파일의 최근 기록이라는 이유로 파일명 수정 항목을 고르지 않는다.
- 다른 파일의 실제 공통 구현을 설명하는 원문을 선택한다.
- 링크를 제거하면 source와 완전히 같다.
