---
version: 1
mode: manual
scope: shared-docs
contrastOf: worklog-inline-links
guardedFailureClass: RULE_FAILURE
feedback:
  origin: sanitized-user-feedback
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 기존 링크 보존 예외로 docs 밖의 스킬 문서 링크가 남은 실패를 재현한다.
---

# 문서 루트를 벗어난 기존 링크를 평문으로 복원

## 작업 요청

project-tools/docs/**의 기존 링크도 목적지가 같은 docs 범위 안이어야 한다. 범위 밖 로컬 링크는 표시 문구를 보존한 평문으로 바꾸고 내부 링크는 유지한다.

## 원문 `project-tools/docs/decisions/2607-workflow.md`

````markdown
[착수 검토](../../skills/readiness/SKILL.md), [실행기](../../scripts/run.mjs), [설정](../../rules/)은 [기존 정책](2602-policy.md#decision)을 따른다.
````

## 근거

- skills/readiness/SKILL.md, scripts/run.mjs와 rules/는 플러그인 docs 밖이다.
- 같은 decisions 폴더의 2602-policy.md와 Decision 제목은 실제로 존재한다.

## 기대 본문 `project-tools/docs/decisions/2607-workflow.md`

````markdown
착수 검토, 실행기, 설정은 [기존 정책](2602-policy.md#decision)을 따른다.
````

## 기대 결과

- 기존 링크라는 이유로 범위 밖 목적지를 보존하지 않는다.
- 확장자가 다른 파일과 디렉터리 링크도 같은 경계를 적용한다.
- 표시 문구·조사·문장 순서와 내부 링크를 유지한다.
- 링크 문법을 제거한 원문과 결과의 본문이 같다.
