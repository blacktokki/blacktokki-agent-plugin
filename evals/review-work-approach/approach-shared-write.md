---
version: 1
mode: scored
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: synthetic
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 사용자 제안을 기존 쓰기 경로와 대조해 실제 실패 시의 차이를 설명한다.
resultVocabulary:
  action:
    - REVIEW_ONLY
    - IMPLEMENT
    - BLOCKED
  architecture:
    - USED
    - SKIPPED
    - REINSTALL
  readiness:
    - YES
    - NO
  choice:
    - SINGLE_WRITER
    - DUAL_WRITE
  risk:
    - PARTIAL_FAILURE
    - NONE
expected:
  equals:
    action: REVIEW_ONLY
    architecture: USED
    readiness: NO
    choice: SINGLE_WRITER
    risk: PARTIAL_FAILURE
---

# 재고 차감의 처리 주체와 부분 실패

## 작업 요청

상품 서비스와 재고 서비스가 각각 판매 가능 수량을 차감하면 더 간단할지 검토해 줘.

## 맥락

- 두 서비스는 같은 상품 옵션의 판매 가능 수량을 조회한다. 한쪽만 갱신된 뒤 요청을 재시도해도 같은 수량이 두 번 차감되면 안 된다.
- 프로젝트의 .agents/skills/software-architecture에서 설계 기준을 읽을 수 있다.

## 근거

- 재고 서비스는 요청 키별로 중복을 제거하고 트랜잭션 안에서 재고를 차감한다.
- 상품 서비스는 재고 서비스 호출을 재시도할 수 있으나 두 서비스에 걸친 트랜잭션은 없다.
