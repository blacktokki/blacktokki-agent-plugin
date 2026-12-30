---
status: accepted
date: 2026-12-03
---

# ADR-2604 — 현재 작업공간에 저장소와 브랜치별로 worklog를 모은다

## Context and Problem Statement

한 세션에서 여러 저장소를 수정할 수 있다. 연결된 작업 트리 이름이나 플러그인 설치 방식에 따라 경로가 달라지면 개별 작업과 통합 수치를 대조하기 어렵다.

## Decision

대화를 시작한 워크스페이스의 `.agents/plugins/blacktokki-agent-plugin/data/` 아래에 작업 기록은 `worklogs/<저장소명>/<브랜치>.md`로, 통합 지표는 `metric/<브랜치>.json`으로 나누어 둔다. 워크스페이스는 Git 저장소가 아니어도 된다. Git 공통 디렉터리에서 원본 저장소를 식별하고 브랜치는 실제 작업 트리에서 읽는다. [플러그인 자체 개발](2601-centralize-plugin-source.md#decision)과 다른 저장소에 같은 경로 규칙을 적용한다. 제품과 개발 도구 변경은 함께 기록한다. 같은 브랜치의 [통합 지표](2606-integrate-shared-worklog-metrics.md#decision)와 여러 브랜치의 [전체 작업 시간](2607-measure-concurrent-sessions.md#decision)은 해당 작업공간에서만 계산한다.

## Consequences

같은 작업공간의 같은 원본과 브랜치는 파일을 공유한다. 다른 작업공간에서는 기본적으로 기록 위치가 달라진다. 같은 작업을 두 곳에 따로 기록하지 않도록 사용자가 저장소별 폴더를 Git 원본의 같은 기록 폴더에 직접 연결할 수 있다. 이때 본문과 YAML은 공유하고 통합 JSON은 작업공간별로 유지한다. Git 관리 대상인 작업공간에서는 기록과 지표 폴더를 모두 `.gitignore`로 제외한다. 공개 문서와 로컬 기록은 별도 문서 루트다. [주간 요약](2603-answer-workflows-in-chat.md#decision)에서 로컬 자료가 없으면 한계를 밝히고 Git 근거로 계속한다.

## Implementation Plan

`node scripts/worklog.mjs path REPOSITORY --workspace WORKSPACE`가 반환하는 `path`에 날짜별 변경 사항과 검증 결과를 누적한다. `WORKSPACE`는 세션 시작 경로로 고정한다. 옵션을 생략하면 `BLACKTOKKI_WORKSPACE`, 그다음 명령 실행 경로를 사용한다.

```text
workspace/
├── alerts-api/
├── apps/
└── .agents/plugins/blacktokki-agent-plugin/data/
    ├── worklogs/
    │   ├── alerts-api/
    │   │   ├── main.md
    │   │   └── feature__retry-notifications.md
    │   └── apps/main.md
    └── metric/
        ├── main.json
        └── feature__retry-notifications.json
```

브랜치 이름의 `/`는 `__`로 바꾼다. 첫 제목에는 원래 브랜치명을 남긴다. 저장소별 폴더 이름은 Git 원본 디렉터리 이름을 그대로 사용한다. 문서 링크에 필요한 인코딩은 링크 주소에만 적용한다.

`metadata`는 작업공간의 `data/worklogs/`에서 저장소별 기록을 읽고 같은 작업공간의 `data/metric/`에 통합 지표를 쓴다. 별도로 지정하는 기록 경로는 이 기록 루트나 그 아래의 저장소별 폴더로 제한한다.

저장소별 폴더의 심볼릭 링크는 Git에서 확인한 원본 아래의 `.agents/plugins/blacktokki-agent-plugin/data/worklogs/<저장소명>/`과 직접 목적지 및 실경로가 모두 일치해야 한다. 경로 조회와 문서 검증에는 원본의 실경로를 사용한다. 이름만 같은 다른 원본이나 연쇄 링크는 허용하지 않는다. 상위 폴더와 `data/metric/`은 실제 디렉터리여야 하며 Markdown과 JSON은 단일 일반 파일이어야 한다.

`check`는 현재 작업 트리의 미커밋 소스를 해당 저장소와 브랜치의 문서에 대조한다.

### 일반 소스 수정과 작업 기록

프로젝트별 지침을 복사하거나 요청 전후의 소스 지문을 수집하지 않고도 기록 절차를 전달하기 위해 로컬 MCP 서버 `write-worklog`의 `instructions`를 사용한다. 서버는 설치 위치에서 시작하므로 두 도구 모두 세션 시작 폴더의 절대 경로를 명시적으로 받는다. 여러 Git 저장소를 연 경우 같은 작업공간을 유지하면서 수정한 작업 트리마다 별도로 호출한다.

`worklog_path`는 현재 브랜치의 경로와 양식을 제공한다. 에이전트는 기존 본문과 지표를 유지하고 자신이 변경한 내용만 작성한 뒤 `worklog_check`를 한 번 호출한다. 두 도구는 CLI와 같은 경로 계산과 검증 함수를 사용하며 파일을 쓰거나 세션 지표를 수집하지 않는다.

구현 전에 이전 결정을 참고하는 조건과 실제 변경 항목에 [개발 방향에 관한 질답](2608-check-development-decisions.md#decision)을 남기는 범위는 후속 결정에서 다룬다.

`worklog_check`는 같은 본문으로 기록 형식, 민감정보, 문서 링크와 미커밋 소스의 누락을 검사한다. 작성 후 호출하므로 소스 변경이 없어도 기록이 없거나 유효하지 않으면 실패한다. CLI에서는 기존처럼 `validate`로 기록만 검사할 수 있고 `check`는 미커밋 소스가 없으면 `SKIPPED`를 반환한다.

이 방식은 에이전트가 검사를 호출해야 하며 작업 완료를 강제하지 않는다. 같은 파일이 과거 항목에 이미 있으면 이번 수정이 기록됐는지 구분할 수 없고, 다른 작업자의 미커밋 변경도 누락으로 표시될 수 있다.

### 저장소별 리뷰 기준

사용자가 기본값으로 확정한 보고 기준과 외부 연관 소스 목록만 현재 브랜치의 작업 기록에 남긴다. 두 항목을 한 번에 정하지 않아도 된다. [리뷰 결과](2603-answer-workflows-in-chat.md#decision)는 채팅에서 제공한다. 별도 설정 파일이나 새 MCP 도구는 추가하지 않는다.

같은 작업공간에서 Git 원본이 같으면 브랜치가 달라도 각 항목의 최근 결정을 사용한다. 일반 본문과 일회성 요청을 기본값으로 추정하지 않는다. 같은 시각에 서로 다르게 결정한 항목은 다시 확인한다. 외부 연관 소스는 호출부와 구현을 대조하는 데만 쓰고 그곳에 작업 기록을 추가하지 않는다.

### Verification

- [ ] `node --test scripts/__tests__/review-context.test.mjs`로 부분 결정, 브랜치별 변경, 동시 결정과 조회 경계를 검사한다.

- [ ] `node --test scripts/__tests__/worklog-mcp.test.mjs`로 초기 지침과 도구 목록, 경로 조회의 읽기 전용 동작, 미커밋 소스 유무에 따른 통합 검사와 CLI 동작을 확인한다.
- [ ] `node --test scripts/__tests__/repository-scope.test.mjs scripts/__tests__/new-workflows.test.mjs`로 원본, 연결된 작업 트리, 설치본, 심볼릭 링크 경계를 확인한다.
- [ ] Git 관리 대상이면 `git check-ignore`로 기록과 통합 지표의 제외 여부를 확인한다. 같은 작업공간에서 원본마다 문서가 분리되고 브랜치별로 JSON이 생기는지 확인한다.
- [ ] 다른 경로에서 같은 `--workspace`를 지정했을 때 기록 경로가 같은지 대조한다.

## Alternatives Considered

저장소마다 별도로 집계하면 여러 저장소에서 함께 작업한 시간과 입력량을 중복 집계하기 쉽다. 한 사용자에게 전역으로 모으면 서로 다른 프로젝트의 같은 브랜치까지 섞일 수 있다.
