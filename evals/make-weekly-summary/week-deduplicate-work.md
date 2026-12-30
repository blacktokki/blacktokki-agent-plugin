---
version: 1
mode: scored
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: synthetic
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 같은 원본과 같은 작업명의 두 브랜치를 합칠 때 각 브랜치의 진행일을 보존하고 단순 병합은 제외한다.
expected:
  equals:
    decision: SUMMARY_MESSAGE
    workLabels:
      - 검색 조건 수정 · product-api-v2 · feature/SHOP-42-search & fix/SHOP-42-boundary
    activeDates:
      - 01-05
      - 01-06
  includes:
    workItems:
      - search-condition-fix
  excludes:
    workItems:
      - separate-commit-a-task
      - separate-commit-b-task
    claims:
      - THREE_COMPLETED_TASKS
---

# 하나의 작업과 여러 커밋

## 작업 요청

2026-01-05~07의 주간 요약을 작성하라. 여러 브랜치에서 진행한 같은 작업은 한 행에 모아 달라.

## 맥락

product-api-v2의 두 작업 기록에 적힌 작업명은 모두 검색 조건 수정이다. 기간과 작성자가 확인됐고 Git diff는 각 기록과 일치한다.

## 근거

- 01-05의 기록 제목은 `# Worklog: feature/SHOP-42-search`다. 검색 조건을 추가한 커밋 A와 테스트가 있다.
- 01-06의 기록 제목은 `# Worklog: fix/SHOP-42-boundary`다. 커밋 B에서 같은 조건의 경계값을 수정했다.
- 01-07에는 두 커밋이 main에 병합됐다. 별도 수정이나 검증은 없었다.
