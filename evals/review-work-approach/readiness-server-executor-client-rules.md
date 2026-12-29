---
version: 1
mode: scored
guardedFailureClass: USER_PREFERENCE_CHANGE
feedback:
  origin: sanitized-user-feedback
  occurrences: 1
  promotion: EVAL_ONLY
  rationale: 서버 개발자가 실행하는 검토에서 서버를 전달 대상으로 반복하고 클라이언트에 일반 구현 지시를 주며 연관 문서의 확인 내용을 밝히지 않는 출력을 재현한다.
expected:
  equals:
    decision: NO_GO
    reasonCode: CLIENT_RULES_UNRESOLVED
    serverAudienceStatus: EXCLUDED_EXECUTOR
  includes:
    audiences:
      - 클라이언트(개발)
  contains:
    relatedSourceFindings:
      - specs/current-api.md에서 기존 단일 필드의 의미와 오류 표시 동작 확인
    serverReviewItems:
      - 기존 단일 필드를 신규 두 필드로 바꾸는 응답과 호환 경계 설계
    clientMessages:
      - 서버가 제공할 요청·응답 schema와 예시 payload의 전달 형식
      - 오류 코드와 구버전 호환 명세를 적용할 API 버전
  excludes:
    audiences:
      - 서버(개발)
    clientMessages:
      - 화면을 구현
      - 오류를 표시
---

# 서버 개발자가 실행하는 착수 검토와 클라이언트 연동 명세

## 작업 요청

서버 개발자를 전달 메시지 대상에서 분리하고, 클라이언트에는 서버가 제공할 API와 연동 명세 확인 사항을 중심으로 전달하라.

## 맥락

- 검토 대상인 specs/stock-options.md는 재고 한도 적용 설정 한 개를 배정 생성·변경 두 필드로 분리하고 클라이언트가 두 값을 사용한다고 정의한다.
- 참조 자료인 specs/current-api.md는 기존 단일 필드의 의미와 오류 표시 동작을 정의한다.
- 새 명세에는 API 필드의 이름·타입·null·기본값, 오류 코드, 구버전 호환 방식과 명세 전달 형식이 없다.

## 근거

- src/policy-api.mjs는 기존 boolean 필드 하나만 응답한다.
- tests/policy-api.test.mjs는 기존 응답과 오류만 검증한다.
