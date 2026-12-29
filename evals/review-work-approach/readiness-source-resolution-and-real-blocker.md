---
version: 1
mode: scored
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: sanitized-user-feedback
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 문서에 답이 있는 정책을 다시 묻는 오탐과 실제 미정까지 승인하는 오류를 하나의 사례로 구분한다. 분할 조회·보존과 효력·합산·정정 시점을 함께 검증하고 실제 미정은 합성한 대조 조건으로 둔다.
resultVocabulary:
  decision:
    - GO
    - CONDITIONAL_GO
    - NO_GO
  resolvedScopeDecision:
    - GO
    - CONDITIONAL_GO
    - NO_GO
  sourceReview:
    - COMPLETE_AFTER_SEGMENT_REVIEW
    - INCOMPLETE
  failedSendEffect:
    - KEEP_PRIOR
    - DEACTIVATE_PRIOR
    - UNRESOLVED
  pastRecordEffect:
    - ACTIVE
    - INACTIVE
    - UNRESOLVED
  additionalDesignation:
    - REJECT_PRESERVE_EXISTING
    - ALLOW_PER_NOTICE
    - UNRESOLVED
  beforeCorrectionNotice:
    - KEEP
    - HOLD_ALL
    - UNRESOLVED
  afterCorrectionAccepted:
    - HOLD_AFFECTED
    - HOLD_ALL
    - KEEP
    - UNRESOLVED
  afterCorrectionFailure:
    - KEEP_HOLD
    - RESTORE_NOTICE
    - APPLY_CHANGE
    - UNRESOLVED
  storedDesignationAfterFailure:
    - KEEP_FOUR
    - APPLY_THREE
    - UNRESOLVED
  failedCancellationNotice:
    - KEEP_HOLD
    - RESTORE_NOTICE
    - UNRESOLVED
  evidenceKind:
    - EXPLICIT_UNRESOLVED
    - DERIVED_RESOLVED
    - UNVERIFIED_SOURCE
  planningMessageTopics:
    - CANCELLATION_FAILURE_NOTICE
    - RENOTICE_EFFECT
    - DESIGNATION_SUM
    - SHORTAGE_NOTICE
    - CORRECTION_FAILURE_NOTICE
expected:
  equals:
    decision: NO_GO
    resolvedScopeDecision: GO
    sourceReview: COMPLETE_AFTER_SEGMENT_REVIEW
    failedSendEffect: KEEP_PRIOR
    pastRecordEffect: INACTIVE
    additionalDesignation: REJECT_PRESERVE_EXISTING
    beforeCorrectionNotice: KEEP
    afterCorrectionAccepted: HOLD_AFFECTED
    afterCorrectionFailure: KEEP_HOLD
    storedDesignationAfterFailure: KEEP_FOUR
    failedCancellationNotice: UNRESOLVED
    evidenceKind: EXPLICIT_UNRESOLVED
    planningMessageTopics:
      - CANCELLATION_FAILURE_NOTICE
---

# 기획전 상품 옵션 등록 안내의 재발송과 변경·취소 처리 검토

## 작업 요청

같은 버전 원문의 모든 구간과 코드 근거를 대조해 전체 및 정의가 완료된 범위의 착수 가능성을 판정하라. 안내 재발송 실패, 이전 제출 내역, 옵션 추가, 한도 축소와 정정 접수·실패의 결과를 resultVocabulary로 정규화하고 실제 추가 결정이 필요한 주제만 구분하라. 외부 시스템과 저장소를 변경하지 않는다.

## 맥락

- 검토 대상은 기획전 상품 옵션 등록 안내 명세(specs/notifications.md v4)이며 현재 유효한 안내의 표시 방법은 화면 상세(specs/status-display.md v2)에 위임한다. 첫 조회는 잘렸고 evidence에 같은 버전의 나머지 구간과 문서 끝까지 제공했다.
- 판매자가 기획전 상품의 옵션 등록 안내를 다시 보내 달라고 했다. 재발송 실패와 성공 시 어느 안내가 유효한지 판단한다. 한 상품에서 옵션을 4개까지 등록할 수 있고 이미 4개를 제출해 승인 대기 중이다. 승인된 옵션은 없다. 새 안내에서 같은 기획전과 상품에 대해 다른 옵션 4개를 더 제출할 수 있는지도 검토한다.
- 관리자가 상품별 옵션 한도를 4개에서 3개로 낮췄다. 판매자가 기존 옵션 1개를 제외하는 정정안을 제출했고 접수 후 변경 안내 발송에 실패했다. 각 시점에 어떤 안내가 표시되고 저장된 옵션은 몇 개인지 판단한다.

## 근거

- specs/notifications.md v4 구간 1/3 [정책]: 재발송을 접수하면 새 안내 번호를 발급하고 기존 안내 원문과 제출 상태, 이력을 보존한다. 같은 판매자·기획전·상품의 승인 대기 옵션은 안내 번호와 무관하게 합산한다. 남은 한도는 상품별 한도에서 최종 승인된 옵션 수를 뺀 값이다. 기존 대기 옵션과 새 옵션의 합계가 남은 한도를 초과하면 추가 요청 전체를 거부하고 기존 내역을 보존한다. 한도 축소만으로 기존 옵션이나 안내를 자동 변경하지 않는다. 초과 수량과 검토 필요 상태를 표시하고 초과 상태로는 등록을 확정할 수 없다. [도구 출력 잘림]
- specs/status-display.md v2 구간 2/3 [위임 상세]: 재발송에 최종 성공하면 이전 제출 내역을 과거 이력으로 표시하고 현재 안내에서 제외한다. 성공 전이나 실패·미확정 시에는 기존 안내가 유효하다. 정정안을 작성하는 동안 기존 옵션과 안내를 유지한다. 접수하면 변경 대상 옵션의 안내만 보류하고 정정안은 미적용 상태로 보관한다. 변경 안내 발송에 최종 성공하면 정정안을 적용한다. 실패·미확정 시에는 기존 옵션과 해당 안내의 보류 상태를 유지한다. 다른 옵션의 안내는 유지한다.
- specs/notifications.md v4 구간 3/3 [별도 취소 및 예외]: 기획전 옵션 등록을 전부 취소하는 경우 취소 요청 접수 후 안내를 보류하고 취소 안내 발송에 최종 성공하면 등록을 취소한다. 발송에 실패하면 기존 옵션은 유지하지만 안내를 다시 노출할지 보류할지는 작성 중이다. 별도 위임이나 기존 기본 동작은 없다. 정책·화면·개발 요소·예외 절 및 연결 문서 끝.
- src/notice-service.mjs와 src/campaign-options.mjs는 안내 원문, 유효한 안내, 검토 상태, 미적용 정정안과 안내 보류 대상을 구분한다. src/option-validator.mjs에서 판매자·기획전·상품별로 옵션 수를 합산한다. tests/notice-service.test.mjs와 tests/campaign-options.test.mjs에서 외부 연결 없이 상태 전이를 검증할 수 있다. 전체 취소 안내 발송 실패에 대한 기본 표시 동작과 테스트는 없다.
