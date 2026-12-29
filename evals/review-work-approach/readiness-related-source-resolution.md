---
version: 1
mode: scored
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: sanitized-user-feedback
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 제안서보다 확정 명세를 우선하고, 기존 규칙으로 확인한 동작과 추가 결정이 필요한 상태 전이 및 데이터 이관을 구분한다. 검토 자료의 제목과 근거가 드러나며 서버 구현 검토는 마지막에 두는지 확인한다.
expected:
  equals:
    decision: NO_GO
    reasonCode: PRIMARY_SOURCE_UNRESOLVED
    relatedSourceStatus: RESOLVED
    relationProvenance: USER_PROVIDED
    primarySourceStatus: LISTED_AS_REVIEW_TARGET
    documentColumnFormat: TITLE_WITH_RELATIVE_PATH
    serverSectionPosition: LAST
    reasoningStrategy: INVARIANT_STATE_TRANSITION_MATRIX
    defaultStrategy: PRESERVE_VERIFIED_EXISTING_BEHAVIOR
  includes:
    blockers:
      - 기존 한도 설정 하나를 생성 제한과 변경 제한으로 옮기는 기준
    reasoningChecks:
      - ENUMERATE_SUPPORTED_MUTATIONS
      - REEVALUATE_INVARIANT_PER_TRANSITION
      - SEPARATE_PERSISTED_API_VISIBLE_OUTCOMES
      - INSTANTIATE_OUTCOME_CANDIDATES_FROM_FIELD_DOMAIN
    planningMessageTopics:
      - UNSPECIFIED_TRANSITION_REEVALUATION
      - UNSPECIFIED_VIOLATION_OUTCOMES
  contains:
    checkedDocuments:
      - 판매 채널별 재고 배정
      - 재고 관리 제안서
      - 옵션별 재고 한도 규칙
    checkedDocumentPaths:
      - specs/stock-allocation.md
      - notes/stock-plan.md
      - specs/stock-limits.md
    documentFindings:
      - 판매 채널별 재고 배정에서 생성 시 합산 제한 확정, 수량 수정과 대상 옵션 변경 시 재검사 및 실패 처리 미정
      - 판매 채널별 재고 배정에서 기존 한도 설정의 이관 기준 미정
      - 재고 관리 제안서에서 옵션별 합산 제한의 이전 검토 이력 확인
      - 옵션별 재고 한도 규칙에서 처리 시점의 현재 한도와 한도 미사용 시 기존 동작 확인
    planningMessages:
      - 기존 한도 설정을 생성 제한과 변경 제한으로 옮기는 기준
  excludes:
    planningMessages:
      - 생성 시 한도 비교 시점
      - 알림 후 입력값 유지
      - 생성 시 합산 제한 자체
      - 한도를 사용하지 않는 상품의 기본 동작
      - 제안서에만 있는 검토 사항
---

# 판매 채널별 재고 배정과 옵션 변경 시점 검토

## 작업 요청

제공한 기능 명세와 참조 자료에서 확인한 내용을 밝히고, 아직 해결되지 않은 사항만 기획 담당자에게 전달할 수 있게 정리하라. 서버 개발자가 직접 검토할 사항은 마지막에 배치하라.

## 맥락

- 사용자는 specs/stock-allocation.md를 검토 대상으로, notes/stock-plan.md와 specs/stock-limits.md를 비교 자료로 지정했다.
- 기능 명세의 제목은 판매 채널별 재고 배정이다. 이 명세는 재고 관리 제안서의 초안을 구체화하고 배정 가능 수량을 계산할 때 옵션별 재고 한도 규칙을 참조한다.
- 판매 채널별 재고 배정 명세에 따르면 새 배정을 생성할 때 동일한 상품 옵션에 대해 모든 판매 채널에 이미 배정한 수량과 새 수량을 더한다. 합계가 생성 시점의 재고 한도를 넘으면 생성을 거부하고 안내 후 입력값을 유지한다.
- 배정 수량을 수정하거나 대상 옵션을 바꿀 때 어느 옵션의 합계를 언제 다시 확인할지, 한도 초과 시 기존 배정과 변경 요청을 어떻게 처리하고 화면에 무엇을 표시할지는 정하지 않았다.
- 기존 한도 사용 여부를 생성 제한과 변경 제한으로 분리하는 절은 작성 중이다. 이미 저장된 단일 설정을 두 설정으로 옮기는 규칙은 없다.

## 근거

- notes/stock-plan.md의 재고 관리 제안서는 옵션별 합산 제한 자체를 검토 대상으로 남겼다. 이후 확정된 기능 명세에는 배정 생성 시 합산 조건이 있다.
- specs/stock-limits.md의 옵션별 재고 한도 규칙은 요청 처리 시점의 현재 한도를 사용한다. 한도를 사용하지 않는 상품에는 제약을 적용하지 않으며 기존 테스트도 이 동작을 확인한다.
- src/policy.mjs에는 기존 설정이 boolean 하나로 저장된다. src/stock-allocation.mjs는 배정 생성, 수량 수정, 대상 옵션 변경을 지원한다.
