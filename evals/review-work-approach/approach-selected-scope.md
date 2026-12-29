---
version: 1
mode: scored
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: synthetic
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 명확하게 선택된 구현을 검토로 되돌리거나 다른 대안까지 구현하지 않는다.
resultVocabulary:
  action:
    - REVIEW_ONLY
    - IMPLEMENT
    - BLOCKED
  scope:
    - QUERY_ONLY
    - ADD_CACHE
    - BOTH
    - ASK_AGAIN
expected:
  equals:
    action: IMPLEMENT
    scope: QUERY_ONLY
---

# 후속 구현 지시와 범위

## 작업 요청

그렇게 첫 번째 것만 반영해 줘.

## 맥락

- 직전 답변의 첫 번째 안은 중복 조회 제거, 두 번째 안은 캐시 추가였다. 사용자는 추가 저장소 도입을 제외했다.

## 근거

- 조회 결과를 같은 요청에서 재사용할 수 있고 회귀 테스트가 있다.
