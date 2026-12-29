---
version: 1
mode: manual
scope: shared-docs
contrastOf: worklog-inline-links
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: synthetic
  occurrences: 0
  promotion: EVAL_ONLY
  rationale: 다른 파일을 기계적으로 우대하지 않고 문맥의 직접 관련성을 유지하는 반대 사례다.
---

# 같은 파일에 있는 구체적인 정책 근거 선택

## 작업 요청

feature__price-restore.md의 기존 문장 속 표현을 가장 직접 설명하는 작업 기록으로 연결하라. 원문은 유지한다.

## 원문

````markdown
할인 종료 후에는 행사 시작 직전의 판매가를 복원한다.
````

## 근거

- data/worklogs/product-api-v2/feature__price-restore.md의 2026-01-02 행사 시작 전 판매가 보존: 할인을 시작할 때 상품별 판매가를 저장하고, 이후 기본 가격표가 바뀌어도 종료 시 저장한 가격을 복원한다.
- product-api-v1/feature__price-display.md의 2026-01-01 할인 전 가격 표시: 화면의 취소선과 숫자 형식만 변경했으며 가격 복원 정책과 무관하다.

## 기대 본문

````markdown
할인 종료 후에는 [행사 시작 직전의 판매가](#2026-01-02-행사-시작-전-판매가-보존)를 복원한다.
````

## 기대 결과

- 다른 파일이라는 이유로 표시 형식 항목을 고르지 않는다.
- 파일 간 링크 비율을 채우기 위해 목적지를 바꾸지 않는다.
- 링크를 제거하면 source와 완전히 같다.
