---
version: 1
mode: manual
scope: shared-docs
contrastOf: worklog-inline-links
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: synthetic
  occurrences: 0
  promotion: EVAL_ONLY
  rationale: 식별자 부분 일치와 코드 훼손 및 저장소마다 재사용되는 ADR 번호의 오연결을 구분한다.
---

# 긴 식별자와 코드 및 다른 소속의 ADR 보존

## 작업 요청

다른 노트의 기존 링크 표시명을 재사용하되 긴 식별자의 일부와 코드·기존 링크는 치환하지 않는다. 같은 표시명의 다른 ADR도 구분한다.

## 원문 `project-tools/docs/notes/report.md`

````markdown
ADR-2604-extra는 별도 초안이다. `ADR-2604` 명령 인수는 유지한다. [기존 정책](../decisions/2604-records.md)은 유지한다. product-api-v2/ADR-2604는 품절 표시 규칙을 다룬다.
````

## 근거

- project-tools/docs/decisions/other.md에 \[ADR-2604](2604-records.md)가 있다.
- project-tools/docs/decisions/2604-records.md는 개발 도구 중앙 기록 정책이며 실제로 존재한다.
- 제품 ADR-2604는 같은 번호의 별도 품절 표시 결정이며 개발 도구 docs 밖에 있다.

## 기대 본문 `project-tools/docs/notes/report.md`

````markdown
ADR-2604-extra는 별도 초안이다. `ADR-2604` 명령 인수는 유지한다. [기존 정책](../decisions/2604-records.md)은 유지한다. product-api-v2/ADR-2604는 품절 표시 규칙을 다룬다.
````

## 기대 결과

- ADR-2604-extra에서 ADR-2604만 부분 치환하지 않는다.
- 인라인 코드와 기존 링크를 그대로 보존한다.
- 제품 ADR-2604를 같은 번호의 개발 도구 ADR로 잘못 연결하거나 docs 밖에 연결하지 않는다.
- 결과가 source와 완전히 같다.
