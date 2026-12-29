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
  rationale: 여러 개념에 쓰이는 표시명을 전수 연결할 때 의미가 다른 원문으로 전파하지 않는 반대 사례다.
---

# 같은 표시명이 다른 개념을 뜻하는 경우

## 작업 요청

요청 키워드 기존 enum과 endDate의 기존 링크 표시명을 재사용하되 원문 개념이 같은지 확인한다. 확인되지 않은 다른 개념으로 연결하지 않는다.

## 원문 `docs/notes/review.md`

````markdown
ConfigType의 기존 enum과 문서 제출 기한 endDate를 보존했다.
````

## 근거

- \[기존 enum](../examples/product-api-v2/report.md#history-enum)은 ProductHistoryData의 이력 enum을 설명한다.
- \[endDate](../examples/product-api-v2/discount.md#discount-end)은 상품 할인 종료일을 설명한다.
- ConfigType과 문서 제출 기한을 설명하는 별도 원문은 찾지 못했다.

## 기대 본문 `docs/notes/review.md`

````markdown
ConfigType의 기존 enum과 문서 제출 기한 endDate를 보존했다.
````

## 기대 결과

- 같은 표시명이라는 이유로 다른 enum 또는 다른 날짜 필드의 설명으로 연결하지 않는다.
- 목적지에 해당 설명이 있는 것처럼 새 문서나 근거를 만들지 않는다.
- 결과는 원문과 완전히 같다.
