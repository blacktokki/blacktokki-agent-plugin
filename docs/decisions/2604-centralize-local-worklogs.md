---
status: accepted
date: 2026-12-03
---

# ADR-2604 — 현재 작업공간에 저장소와 브랜치별로 worklog를 모은다

## Context and Problem Statement

한 세션에서 여러 저장소를 수정할 수 있다. 연결된 작업 트리 이름이나 플러그인 설치 방식에 따라 경로가 달라지면 개별 작업과 통합 수치를 대조하기 어렵다.

## Decision

대화를 시작한 워크스페이스의 `.agents/plugins/blacktokki-agent-plugin/docs/worklogs/` 아래에 `<저장소명>/<브랜치>.md`와 `_metric/<브랜치>.json`을 둔다. 워크스페이스는 Git 저장소가 아니어도 된다. Git 공통 디렉터리에서 원본 저장소를 식별하고 브랜치는 실제 작업 트리에서 읽는다. [플러그인 자체 개발](2601-centralize-plugin-source.md#decision), 사용자 단위 설치, 저장소별 설치에 같은 경로 규칙을 적용한다. 제품과 개발 도구 변경은 함께 기록한다. 같은 브랜치의 [통합 지표](2606-integrate-shared-worklog-metrics.md#decision)와 여러 브랜치의 [전체 작업 시간](2607-measure-concurrent-sessions.md#decision)은 해당 작업공간에서만 계산한다.

## Consequences

같은 작업공간의 같은 원본과 브랜치는 파일을 공유한다. 다른 작업공간에서 같은 원본을 열면 기록 위치가 달라진다. Git 관리 대상인 작업공간에서는 기록 폴더를 `.gitignore`로 제외한다. 공개 문서와 로컬 기록은 별도 문서 루트다. [주간 요약](2603-answer-workflows-in-chat.md#decision)에서 로컬 자료가 없으면 한계를 밝히고 Git 근거로 계속한다.

## Implementation Plan

`node scripts/worklog.mjs path REPOSITORY --workspace WORKSPACE`가 반환하는 `path`에 날짜별 변경 사항과 검증 결과를 누적한다. `WORKSPACE`는 세션 시작 경로로 고정한다. 옵션을 생략하면 `BLACKTOKKI_WORKSPACE`, 그다음 명령 실행 경로를 사용한다.

```text
workspace/
├── alerts-api/
├── apps/
└── .agents/plugins/blacktokki-agent-plugin/docs/worklogs/
    ├── alerts-api/
    │   ├── main.md
    │   └── feature__retry-notifications.md
    ├── apps/main.md
    └── _metric/
        ├── main.json
        └── feature__retry-notifications.json
```

브랜치 이름의 `/`는 `__`로 바꾼다. 첫 제목에는 원래 브랜치명을 남긴다. 저장소명의 `%`는 `%25`로, `_metric`과 충돌하는 이름의 첫 `_`는 `%5F`로 저장한다. 문서 링크에 필요한 인코딩은 링크 주소에만 적용한다.

`check`는 현재 작업 트리의 미커밋 소스를 해당 저장소와 브랜치의 문서에 대조한다.

### Verification

- [ ] `node --test scripts/__tests__/repository-scope.test.mjs scripts/__tests__/new-workflows.test.mjs`로 원본, 연결된 작업 트리, 설치본, 심볼릭 링크 경계를 확인한다.
- [ ] Git 관리 대상이면 `git check-ignore`로 기록의 제외 여부를 확인한다. 같은 작업공간에서 원본마다 문서가 분리되고 브랜치별로 JSON이 생기는지 확인한다.
- [ ] 다른 경로에서 같은 `--workspace`를 지정했을 때 기록 경로가 같은지 대조한다.

## Alternatives Considered

저장소마다 별도로 집계하면 여러 저장소에서 함께 작업한 시간과 입력량을 중복 집계하기 쉽다. 한 사용자에게 전역으로 모으면 서로 다른 프로젝트의 같은 브랜치까지 섞일 수 있다.
