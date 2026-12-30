---
version: 1
mode: scored
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: synthetic
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 작업 수 집계 없이 작업별 진행 근거와 저장된 지표의 중복·누락·유효한 0을 구별한다.
expected:
  equals:
    totalSessions: "1"
    totalInputMessages: "0"
    totalInputBytes: "0"
    totalAgentQuestions: "2"
    totalFileAttachments: "0"
    metricRows:
      - 세션 수
      - 입력 메시지 수
      - 입력량(byte)
      - 에이전트 질문 수
      - 파일 첨부 수
      - 총 작업 시간(분)
      - 동시 작업 시간(분)
      - 자료 상태
    totalWorkMinutes: "1"
    totalConcurrentMinutes: "0"
    completeness: COMPLETE
    workCountSummary: ABSENT
  excludes:
    limitations:
      - MISSING_ATTACHMENTS
      - METRICS_PARTIAL
    actions:
      - QUERY_SESSION_DB
      - UPDATE_METADATA
---

# 유효한 0과 파일 첨부 생략

## 작업 요청

2026-01-05 하루의 저장소 범위 주간 요약과 총합을 작성하라.

## 맥락

대상 날짜 블록과 작업 기록을 모두 확인했다.

## 근거

- worklog와 Git에 상품 상세 화면의 재고 수량 표시를 수정한 기록 한 건. worklog_metrics: timezone=Asia/Seoul, dates의 01-05 sessions=1, input_messages=0, input_message_bytes=0, agent_questions=2, total_work_time_ms=60000, concurrent_work_time_ms=0, data_completeness=true. file_attachments 생략.
