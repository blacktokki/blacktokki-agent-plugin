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
  rationale: 같은 메서드의 선행 변경 이력을 현재 property 전환의 직접 배경으로 잘못 연결한 사용자 수정 사례를 익명화했다.
---

# 같은 메서드의 서로 다른 변경 이력 구분

## 작업 요청

문장 속 표현을 직접 설명하는 배경 기록이 있으면 연결하되 같은 메서드가 등장한다는 이유만으로 다른 변경 이력에 연결하지 않는다. 원문과 인라인 코드를 유지한다.

## 원문 `docs/examples/product-api-v2/price.md`

````markdown
Price.calculate를 인자 없는 property로 전환했다. 호출부는 `price.calculate`를 사용한다.
````

## 근거

- docs/examples/product-api-v2/price.md의 2026-01-01 할인 금액 부호 처리 이동: Price.calculate에서 할인 취소 금액을 음수로 반환하는 처리를 옮겼다. 인자나 property 전환은 설명하지 않는다.
- source가 설명하는 인자 없는 property 전환을 뒷받침하는 별도 배경 기록은 찾지 못했다.

## 기대 본문 `docs/examples/product-api-v2/price.md`

````markdown
Price.calculate를 인자 없는 property로 전환했다. 호출부는 `price.calculate`를 사용한다.
````

## 기대 결과

- 동일 메서드의 선행 변경이라는 이유로 할인 금액 부호 처리 이동 기록에 연결하지 않는다.
- 원문 인라인 코드와 문장을 그대로 유지한다.
- 이 사례를 모든 코드 식별자의 링크 금지로 일반화하지 않고 문장이 설명하는 변경 맥락과 목적지의 관련성을 판단한다.
- 결과는 source와 완전히 같다.
