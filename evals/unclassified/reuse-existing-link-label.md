---
version: 1
mode: manual
scope: shared-docs
contrastOf: worklog-inline-links
guardedFailureClass: USER_PREFERENCE_CHANGE
feedback:
  origin: sanitized-user-feedback
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 다른 노트에서 이미 사용한 링크 표시명을 연결 키워드로 재사용하라는 명시적 요청을 검토한다.
---

# 다른 노트의 링크 표시명을 같은 문맥에 재사용

## 작업 요청

project-tools/docs/**의 다른 노트에서 사용한 링크 표시명도 같은 문맥의 평문에 재사용한다. 실제 목적지·앵커를 확인하고 삽입 노트 기준 상대경로를 계산하며 원문을 유지한다.

## 원문 `project-tools/docs/examples/product-api-v2/main.md`

````markdown
project-tools/ADR-2604의 중앙 기록 원칙을 따르고 project-tools/ADR-2604의 경계도 확인했다.
````

## 근거

- project-tools/docs/decisions/2606-metrics.md에 \[ADR-2604](2604-records.md)가 있다.
- 실제 목적지는 project-tools/docs/decisions/2604-records.md이고 중앙 기록 정책을 설명한다. 문서 제목은 원본 저장소에 로컬 기록을 모은다이며 표시명과 다르다.

## 기대 본문 `project-tools/docs/examples/product-api-v2/main.md`

````markdown
[project-tools/ADR-2604](../../decisions/2604-records.md)의 중앙 기록 원칙을 따르고 project-tools/ADR-2604의 경계도 확인했다.
````

## 기대 결과

- 문서 제목에 없는 표시명 ADR-2604를 다른 노트의 기존 링크에서 재사용한다.
- 원래 노트의 href 문자열을 복사하지 않고 삽입 노트 기준으로 경로를 다시 계산한다.
- 같은 항목의 동일 키워드는 첫 언급만 연결한다.
- 링크 문법을 제거한 본문과 source가 완전히 같다.
