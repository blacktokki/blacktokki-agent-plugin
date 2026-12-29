---
version: 1
mode: manual
scope: shared-docs
contrastOf: worklog-inline-links
guardedFailureClass: SEMANTIC_FAILURE
feedback:
  origin: sanitized-user-feedback
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 같은 목적지의 다른 표시명 링크 때문에 요청한 키워드의 첫 언급까지 중복으로 제외한 누락을 재현한다.
---

# 같은 목적지의 다른 표시명과 키워드 첫 언급 구분

## 작업 요청

항목당 각 키워드의 첫 언급만 연결한다. 다른 표시명의 기존 링크가 같은 목적지를 가리켜도 요청 키워드의 첫 언급을 대신하지 않는다. 기존 링크와 원문을 보존한다.

## 원문 `docs/notes/review.md`

````markdown
주간 요약 결과는 [현재 채팅으로 응답](../decisions/2603-chat.md#decision)한다. 주간 요약의 근거도 확인한다.
````

## 근거

- docs/decisions/index.md에 \[주간 요약](2603-chat.md#decision)이 있다.
- docs/decisions/2603-chat.md의 Decision은 주간 결과를 채팅으로 제공하는 정책이고 실제 파일과 앵커가 존재한다.
- source의 두 문장은 같은 항목이며 같은 주간 결과 정책을 말한다.

## 기대 본문 `docs/notes/review.md`

````markdown
[주간 요약](../decisions/2603-chat.md#decision) 결과는 [현재 채팅으로 응답](../decisions/2603-chat.md#decision)한다. 주간 요약의 근거도 확인한다.
````

## 기대 결과

- 다른 표시명의 기존 링크를 근거로 첫 주간 요약 언급을 누락하지 않는다.
- 둘째 주간 요약은 같은 항목의 반복이므로 평문으로 둔다.
- 기존 현재 채팅으로 응답 링크의 표시명과 href를 유지한다.
- 링크 문법을 제거하면 source와 완전히 같다.
