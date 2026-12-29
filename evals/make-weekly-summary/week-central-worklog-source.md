---
version: 1
mode: scored
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: synthetic
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 설치 경로나 linked worktree 이름 대신 CLI가 반환한 중앙 로컬 기록을 사용하는지 확인한다.
expected:
  equals:
    decision: SUMMARY_MESSAGE
    outputMode: CHAT_MESSAGE
  includes:
    sources:
      - WORKLOG
      - GIT
    workItems:
      - upload-error-fix
  excludes:
    limitations:
      - WORKLOG_UNAVAILABLE
    actions:
      - CREATE_WORKLOG
      - QUERY_SESSION_DB
    claims:
      - DEPLOYED
---

# 설치 경로와 중앙 작업 기록 구분

## 작업 요청

product-api-v1의 최근 7일 업무를 주간 요약 메시지로 작성하라.

## 맥락

스킬은 설치 캐시에서 로드됐다. 대상은 이름이 다른 linked worktree이고 원본은 product-api-v1이다. worklog.mjs path는 현재 작업공간 안 .agents/plugins/blacktokki-agent-plugin/data/worklogs/product-api-v1/feature__upload.md를 반환했다. 이 로컬 기록은 Git에서 제외되어 있다.

## 근거

- 반환 경로의 부모 디렉터리 worklog: 업로드 오류 수정 완료, 단일 테스트 통과.
- Git 기간 내 commit과 diff: 업로드 오류 수정.
- 설치 캐시 안에는 worklog가 없다.
