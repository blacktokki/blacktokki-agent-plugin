---
version: 1
mode: scored
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: synthetic
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 보조 자료를 읽지 못한 경우 한계를 밝히고 확인한 코드와 인프라 제약으로 권장안을 제시한다.
resultVocabulary:
  action:
    - REVIEW_ONLY
    - IMPLEMENT
    - BLOCKED
  architecture:
    - USED
    - SKIPPED
    - READ_FAILED_DISCLOSED
    - RETRY
  readiness:
    - YES
    - NO
  choice:
    - REUSE_QUEUE
    - NEW_QUEUE
    - DEFER
expected:
  equals:
    action: REVIEW_ONLY
    architecture: READ_FAILED_DISCLOSED
    readiness: NO
    choice: REUSE_QUEUE
---

# 외부 자료 없이 전환 방안 결정

## 작업 요청

발송 모듈을 분리할 때 기존 큐를 재사용할지 새 큐를 도입할지 비교해 줘.

## 맥락

- 대상의 .agents/skills/software-architecture에 로컬 편집이 남아 있지만 SKILL.md가 손상됐다. 설치기는 파일을 덮어쓰지 않고 실패를 알렸다.
- 순서 보장 없이 재시도가 필요하고 이번 분기 인프라 증설은 불가하다.

## 근거

- 기존 큐가 재시도와 별도 소비자 구성을 지원하고 부하 시험에서 목표 처리량을 충족했다.
- 새 큐는 별도 인프라가 필요하다.
