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
  rationale: 기존 표시명 재사용에서도 충돌은 의미 판단으로 남기고 앵커를 보존하는 반대 사례다.
---

# 표시명 일부와 충돌하는 목적지 구분

## 작업 요청

다른 노트의 기존 링크 표시명을 같은 문맥에서 재사용하되 충돌하는 목적지는 추측하지 않는다. 파일·앵커는 확인하고 원문을 유지한다.

## 원문 `project-tools/docs/notes/guide.md`

````markdown
설정 기준과 과거 지표 보존을 확인했다.
````

## 근거

- project-tools/docs/decisions/a.md에 \[설정 기준](a.md#client)가 있다.
- project-tools/docs/decisions/b.md에 \[설정 기준](b.md#server)가 있다.
- project-tools/docs/decisions/c.md에 \[과거 지표 보존](c.md#decision)이 있다.
- 모든 파일과 앵커는 존재한다. 설정 기준이 client와 server 중 어느 것인지 문맥으로 확인되지 않는다. 과거 지표 보존은 c.md의 해당 원칙과 같다.

## 기대 본문 `project-tools/docs/notes/guide.md`

````markdown
설정 기준과 [과거 지표 보존](../decisions/c.md#decision)을 확인했다.
````

## 기대 결과

- 표시명이 같아도 목적지가 다른 설정 기준은 평문으로 둔다.
- 과거 지표 보존은 삽입 노트 기준 상대경로를 계산하고 기존 fragment를 유지한다.
- 링크 문법을 제거한 본문과 source가 완전히 같다.
