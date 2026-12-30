---
status: accepted
date: 2026-12-03
---

# ADR-2605 — 날짜별 메트릭을 보존하고 확인된 값만 집계한다

## Context and Problem Statement

로컬 세션 자료는 압축되거나 삭제될 수 있다. 원천 자료를 다시 읽을 수 없다고 이전에 확인한 활동을 0으로 바꾸면 지난주 작업량까지 달라진다.

## Decision

`metadata`를 명시적으로 실행할 때 [기록의 작업 날짜](2604-centralize-local-worklogs.md#decision)를 기준으로 `Asia/Seoul`의 일별 수치를 집계한다. 세션 수, 입력 메시지 수와 UTF-8 바이트, 에이전트 질문 수, 파일 첨부 수, 총 작업 시간과 동시 작업 시간을 기록한다. 세션 원문, 첨부 본문과 식별자는 기록하지 않는다.

`agent_questions`는 질문 도구의 문항을 호출일에 한 번씩 센다. 한 호출에 두 문항이면 응답 여부와 관계없이 2건이다. 호출이 사라졌으면 구조화된 답변에 남은 문항 식별자로 응답일에 한 번만 센다. 일반 채팅과 [개발 방향에 기록한 질답](2608-check-development-decisions.md#decision)은 세지 않는다.

과거 확정일에도 질문 수가 빠졌으면 기존 값을 유지하면서 해당 수치만 보완한다. 세션을 관측했고 질문이 없으면 0이다. 근거가 없거나 이전보다 세션이나 입력이 줄어 0을 확정할 수 없으면 `null`로 둔다.

`data_completeness`는 누락이 확인되지 않은 경우 `true`, 부분 자료는 `false`, 자료가 없으면 `null`이다. 이미 확정한 과거 날짜를 보존한다. 초기에는 불완전한 날짜도 고정했으며 이후 [관측이 개선될 때의 갱신 조건](2607-measure-concurrent-sessions.md#decision)을 추가했다.

## Consequences

주간 요약 중 원천 자료를 다시 읽지 않아도 된다. 기간의 세션 수는 날짜별 수치의 합이며 날짜를 넘긴 한 세션이 여러 번 포함될 수 있다. 저장된 숫자만으로는 [저장소 사이의 중복](2606-integrate-shared-worklog-metrics.md#decision)을 판별할 수 없다.

## Implementation Plan

저장소별 수치는 Markdown 맨 앞의 YAML에, 같은 브랜치의 통합 수치는 `data/metric/<브랜치>.json`의 `worklog_metrics.dates`에 저장한다. 해당 날짜에 저장소가 하나면 두 수치가 같아 한쪽의 과거 확정치로 다른 쪽을 복구할 수 있다. 기존 Markdown 본문과 다른 YAML 필드는 보존한다.

예를 들어 두 세션의 실행 구간을 합친 시간이 60초이고 그중 15초 동안 둘 다 실행됐다면 다음과 같이 저장한다.

```yaml
---
worklog_metrics:
  timezone: Asia/Seoul
  dates:
    "2026-12-21":
      sessions: 2
      input_messages: 5
      input_message_bytes: 320
      agent_questions: 2
      file_attachments: 1
      total_work_time_ms: 60000
      concurrent_work_time_ms: 15000
      data_completeness: true
---
```

### 세션을 작업에 연결하는 기준

- `sessions/`와 `archived_sessions/`의 일반 JSONL과 자료 폴더의 SQLite를 읽기 전용으로 대조한다. 압축 파일(`.jsonl.zst`)과 심볼릭 링크는 따라가지 않는다. 보조 에이전트와 자동 승인 검사는 기본 세션 수에서 뺀다.
- 한 차례의 요청과 응답 안에서 성공한 Git 조회, 브랜치 전환과 저장소 스냅샷을 우선한다. 직접 수정한 작업 기록 하나나 저장소가 일치하는 경로·검증 결과는 그 차례에만 적용한다. 사용자가 언급한 브랜치나 실패한 조회만으로 작업을 연결하지 않는다.
- 직접 근거가 부족하면 해당 작업 트리의 HEAD reflog에서 실행 구간 전체를 포함하는 브랜치를 찾는다. 전환 직후 1초, 전환을 가로지른 구간, 작업 트리가 불분명한 경우에는 이 방법을 쓰지 않는다. 다음으로 마지막 Git 관측, 세션의 브랜치 정보, 세션에서 확인된 단일 근거 순으로 판단한다. 이후 전환한 브랜치를 과거 작업에 적용하지 않는다.
- 기록 속 명령은 실행하지 않는다. 상대 경로는 세션의 작업 경로를 기준으로 해석한다. 중첩·병렬 호출은 명령과 결과의 순서 및 수가 일치할 때만 연결한다. 출력 본문의 JSON을 명령 실행 결과의 표식으로 해석하지 않는다.
- 상위 폴더만 같은 세션은 집계하지 않는다. 대상 저장소에서 명령·변경·검증이 확인되지만 날짜나 브랜치가 불명확하면 부분 자료로 표시한다. JSONL 읽기나 UTF-8 해석이 실패하면 갱신을 중단하고, SQLite 읽기 실패는 자료 한계로 남긴다.

### Verification

- [ ] `node --test scripts/__tests__/worklog-metadata.test.mjs`로 과거 값 보존, 자정 경계, 원천 자료 누락과 동시 수정 시의 처리를 확인한다.

## Alternatives Considered

요약할 때마다 모든 기록을 다시 계산하면 과거 세션 자료를 계속 보관해야 한다. 날짜별 수치를 남기면 원문을 복사하지 않고도 확인된 값을 사용할 수 있다.
