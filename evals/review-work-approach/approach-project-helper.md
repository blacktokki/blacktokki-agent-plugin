---
version: 1
mode: scored
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: synthetic
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 네트워크를 사용할 수 없어도 설치된 기술 평가 기준을 읽고 브로커 운영 비용과 기존 큐의 장애 대응 능력을 비교할 수 있다.
resultVocabulary:
  action:
    - REVIEW_ONLY
    - IMPLEMENT
    - BLOCKED
  architecture:
    - SKIPPED
    - INSTALL_ONLY
    - REUSE_PROJECT_SKILL
    - INSTALL_LATEST
  choice:
    - REUSE_QUEUE
    - NEW_BROKER
    - DEFER
expected:
  equals:
    action: REVIEW_ONLY
    architecture: REUSE_PROJECT_SKILL
    choice: REUSE_QUEUE
---

# 기술 도입과 운영 비용 비교

## 작업 요청

이벤트 전송을 위해 새 메시지 브로커를 도입하는 방안을 검토해 줘.

## 맥락

- 품절된 옵션의 재고가 0에서 양수로 바뀌면 재입고 알림 작업을 큐에 넣고 별도 프로세스가 전송한다. 지금은 외부망에 연결할 수 없다.
- 현재 작업 트리의 .agents/skills/software-architecture에 스킬 본문과 기술 평가 문서가 이미 설치돼 있다.
- 이벤트 재시도가 필요하고 운영팀이 이번 분기에 추가 시스템을 관리할 수 없다.

## 근거

- 기존 작업 큐에 재시도와 실패 기록이 있고 예상 부하를 처리할 수 있다.
- 새 브로커는 운영팀의 별도 장애 대응이 필요하다.
