---
version: 1
mode: manual
scope: shared-docs
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: sanitized-user-feedback
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 기록 목록을 추가하는 대신 기존 문장 속 표현에 링크를 붙이려는 의도를 보존한다. 공통 기록 규칙의 수동 의미 검토용이며 스킬 채점 suite에 포함하지 않는다.
---

# 작업 기록에서 의미가 확인된 표현만 연결

## 작업 요청

기존 worklog의 문장 속 키워드를 관련 작업 기록으로 연결하라. 원문은 유지한다.

## 원문

````markdown
재고가 0인 옵션에 품절 표시 규칙을 적용하고 메타데이터를 보존했다. 재입고 후에도 품절 표시 규칙이 올바르게 적용되는지 확인했다.
````

## 근거

- data/worklogs/product-api-v2/main.md의 2026-01-02 품절 표시 규칙 확정: 옵션별 재고가 0이 되면 품절로 표시하고 재입고되면 표시를 해제하는 조건을 설명한다.
- data/worklogs/product-api-v2/main.md의 2026-01-03 메타데이터 보존: 로그 집계 숫자를 보존하는 변경이며 현재 문장의 메타데이터가 이를 뜻하는지는 확인되지 않았다.

## 기대 본문

````markdown
재고가 0인 옵션에 [품절 표시 규칙](main.md#2026-01-02-품절-표시-규칙-확정)을 적용하고 메타데이터를 보존했다. 재입고 후에도 품절 표시 규칙이 올바르게 적용되는지 확인했다.
````

## 기대 결과

- 링크를 제거하면 source와 완전히 같다.
- 별도의 관련 기록 절이나 용어 문서를 만들지 않는다.
- 문맥이 불분명한 메타데이터는 평문으로 둔다.
- 같은 항목의 동일 키워드는 첫 언급만 연결한다.
