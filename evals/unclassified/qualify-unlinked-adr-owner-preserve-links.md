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
  rationale: 같은 ADR 번호가 개발 도구와 여러 저장소에서 재사용되므로 링크 없는 언급의 소속은 명시하되 이미 링크가 있는 표시는 유지하라는 사용자 기준을 검토한다.
---

# 링크 없는 ADR에 소속명 보완

## 작업 요청

project-tools/docs에서 링크 없는 ADR 언급은 소속명/ADR-번호 형식으로 명시한다. 이미 링크가 걸린 표시명·목적지는 보존하고 코드·명령·날짜·결정 내용은 유지한다. 제목이 바뀌면 들어오는 앵커를 확인하며 docs 밖의 새 링크는 만들지 않는다.

## 원문 `project-tools/docs/examples/product-api-v2/feature__product-history.md`

````markdown
## 2026-01-02 ADR-2604로 품절 표시 관리

ADR-2604와 Django ADR-2401을 확인했다. [ADR-2604](../../decisions/2604-records.md)와 ADR-2605는 기록 보존을 설명한다.

`ADR-2604` 명령 인수는 유지한다.
````

## 근거

- 첫 제목과 첫 본문의 ADR-2604는 product-api-v2의 품절 표시 결정이며 개발 도구 docs 밖이다.
- Django ADR-2401은 product-api-v1 저장소의 결정이다.
- 기존 링크의 실제 목적지는 개발 도구 중앙 기록 결정이고 docs 안에 있다. 마지막 평문 ADR-2605는 개발 도구 과거 지표 보존 결정이다.
- 각 결정 본문으로 소속을 확인했다. 기존 제목을 가리키는 들어오는 링크는 없다.

## 기대 본문 `project-tools/docs/examples/product-api-v2/feature__product-history.md`

````markdown
## 2026-01-02 product-api-v2/ADR-2604로 품절 표시 관리

product-api-v2/ADR-2604와 Django product-api-v1/ADR-2401을 확인했다. [ADR-2604](../../decisions/2604-records.md)와 project-tools/ADR-2605는 기록 보존을 설명한다.

`ADR-2604` 명령 인수는 유지한다.
````

## 기대 결과

- 링크 없는 제목·본문의 ADR 번호에 실제 소속명을 명시한다.
- 삽입 문서가 product-api-v2 기록이어도 다른 소속의 ADR은 각각 구분한다.
- 기존 링크의 표시명 ADR-2604와 href는 그대로 보존한다.
- ADR 번호가 같다는 이유로 제품 결정을 하네스 결정에 연결하거나 docs 밖 링크를 추가하지 않는다.
- 소속명 보완 외의 원문·날짜·명령·기존 링크는 모두 같다.
