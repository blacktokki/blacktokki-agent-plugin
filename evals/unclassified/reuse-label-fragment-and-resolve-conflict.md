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
  rationale: 표시명이 같아도 목적지가 여럿이거나 설명하는 개념이 다르면 링크를 만들지 않는지 확인한다.
---

# 다른 노트의 링크를 재사용할 때 표시명과 문맥 구분

## 작업 요청

두 노트에서 기존 표시명을 찾아 같은 개념을 설명하는 문서로 연결하라. 목적지를 확정할 수 없으면 평문으로 두고 원문과 링크 대상의 제목 앵커를 유지하라.

## 원문 `project-tools/docs/notes/guide.md`

````markdown
설정 기준과 과거 지표 보존을 확인했다.
````

## 원문 `project-tools/docs/notes/review.md`

````markdown
ConfigType의 기존 enum과 문서 제출 기한 endDate를 보존했다.
````

## 근거

- project-tools/docs/notes/index.md에는 \[설정 기준](../decisions/a.md#client)과 \[설정 기준](../decisions/b.md#server)이 있다. guide.md에는 클라이언트와 서버 중 어느 쪽을 말하는지 단서가 없다.
- 같은 색인의 \[과거 지표 보존](../decisions/c.md#decision)은 guide.md에서 확인한 보존 원칙을 설명한다.
- 색인의 \[기존 enum](../examples/product-api-v2/report.md#history-enum)은 ProductHistoryData의 이력 enum을, \[endDate](../examples/product-api-v2/discount.md#discount-end)는 상품 할인 종료일을 설명한다.
- 모든 목적지 파일과 앵커는 존재한다. ConfigType과 문서 제출 기한을 설명하는 별도 문서는 찾지 못했다.

## 기대 본문 `project-tools/docs/notes/guide.md`

````markdown
설정 기준과 [과거 지표 보존](../decisions/c.md#decision)을 확인했다.
````

## 유지할 경로

- project-tools/docs/notes/review.md

## 기대 결과

- 설정 기준은 두 목적지 중 하나를 임의로 선택하지 않고 평문으로 둔다.
- 과거 지표 보존은 guide.md 기준 상대 경로와 기존 제목 앵커를 유지해 연결한다.
- 기존 enum과 endDate는 각각 다른 유형과 다른 날짜를 설명하므로 연결하지 않는다. 없는 문서나 근거를 만들지 않는다.
- 링크 문법을 제거하면 두 노트의 본문이 각 원문과 완전히 같다.
