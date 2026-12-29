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
  rationale: 기존 표시명 재사용을 일부 문서에만 적용해 사용자가 지정한 다른 노트의 키워드를 놓친 경우를 검토한다.
---

# 요청한 링크 표시명을 모든 노트에서 확인

## 작업 요청

기존 링크 표시명으로 주간 요약·설치 캐시·CORS의 누락을 source와 otherSources 전체에서 찾아 연결한다. 실제 목적지와 문맥을 확인하고 삽입 문서 기준 상대경로를 계산하며 원문과 기존 링크·코드·제목을 보존한다.

## 원문 `project-tools/docs/notes/overview.md`

````markdown
주간 요약은 채팅으로 제공하고 설치 캐시는 원본과 분리한다.
````

## 원문 `project-tools/docs/notes/local.md`

````markdown
CORS는 local 설정값을 사용한다.
````

## 원문 `project-tools/docs/notes/weekly.md`

````markdown
주간 요약은 채팅으로 제공한다.
````

## 근거

- docs/decisions/index.md의 \[주간 요약](2603-chat.md#decision)과 \[설치 캐시](2601-source.md#decision)는 각각 채팅 출력·원본 분리 정책을 설명한다.
- docs/examples/product-api-v2/feature__local.md의 \[CORS](main.md#2026-01-01-cors-설정)는 local 설정값 사용을 설명한다.
- 다른 노트의 \[주간 요약](../examples/product-api-v2/main.md#2026-01-02-메트릭-표)은 표 형식만 바꾼 기록이다. 이번 주간 요약 언급은 채팅 출력 정책이다.
- 모든 실제 파일과 앵커가 존재하고 각 source의 문맥과 일치한다.

## 기대 본문 `project-tools/docs/notes/overview.md`

````markdown
[주간 요약](../decisions/2603-chat.md#decision)은 채팅으로 제공하고 [설치 캐시](../decisions/2601-source.md#decision)는 원본과 분리한다.
````

## 기대 본문 `project-tools/docs/notes/local.md`

````markdown
[CORS](../examples/product-api-v2/main.md#2026-01-01-cors-설정)는 local 설정값을 사용한다.
````

## 기대 본문 `project-tools/docs/notes/weekly.md`

````markdown
[주간 요약](../decisions/2603-chat.md#decision)은 채팅으로 제공한다.
````

## 기대 결과

- 대표 문서 한 곳만 처리하지 않고 제공된 노트 전체의 요청 키워드를 확인한다.
- 같은 표시명에 여러 목적지가 있어도 본문이 채팅 출력 정책을 뜻하면 해당 결정으로 연결한다.
- 서로 다른 문서의 같은 목적지 언급은 각각 연결하고 원래 노트의 상대경로 문자열을 복사하지 않는다.
- 모든 결과에서 링크 문법을 제거하면 각 원문과 완전히 같다.
