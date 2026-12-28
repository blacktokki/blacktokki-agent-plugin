---
status: accepted
date: 2026-12-03
---

# ADR-2604 — 원본 저장소의 중앙 경로에 로컬 worklog를 모은다

## Context and Problem Statement

같은 브랜치를 연결된 작업 트리에서 다시 열거나 플러그인을 갱신해도 앞선 기록을 찾을 수 있어야 한다. 작업 트리의 폴더 이름과 설치 캐시의 위치는 바뀔 수 있다.

## Decision

Git 공통 디렉터리에서 원본 저장소를 식별한다. 같은 원본과 브랜치는 하나의 Markdown 파일을 사용한다. 대상 Git 원본의 `plugin.json`이 `blacktokki-agent-plugin`을 선언하면 [플러그인 원본](2601-centralize-plugin-source.md#decision)의 `docs/worklogs/`에 개발 기록과 지표를 모은다. 다른 저장소는 기존대로 Git 원본의 상위 폴더에 있는 `.blacktokki-agent-plugin/docs/worklogs/`를 공유한다. 제품 변경과 개발 도구 변경은 [별도의 범주](2606-integrate-shared-worklog-metrics.md#decision)로 기록한다.

## Consequences

여러 작업 트리에서 기록을 공유한다. 플러그인 개발 기록에서는 같은 `docs/`의 설계 결정을 참조할 수 있다. 루트 `.gitignore`가 `/docs/worklogs/`를 제외하므로 공개 문서에는 로컬 기록으로 향하는 링크를 넣지 않는다. 새로 복제한 저장소나 다른 장비에는 로컬 기록이 없을 수 있다. [주간 요약](2603-answer-workflows-in-chat.md#decision)에서는 이 한계를 밝히고 Git 근거로 계속한다.

## Implementation Plan

`node scripts/worklog.mjs path REPOSITORY`가 반환하는 `path`에 날짜별 변경 사항과 검증 결과를 누적한다. 예를 들어 `alerts-api`에서 `feature/retry-notifications` 브랜치로 제품 코드와 개발 도구를 함께 수정하면 두 기록은 다음 위치에 놓인다.

```text
작업공간/
├── alerts-api/                         # Git 원본 저장소
├── blacktokki-agent-plugin/
│   └── docs/worklogs/
│       ├── blacktokki-agent-plugin/main.md
│       └── blacktokki-agent-plugin-harness/main.md
└── .blacktokki-agent-plugin/
    └── docs/worklogs/
        ├── alerts-api/feature__retry-notifications.md
        └── alerts-api-harness/feature__retry-notifications.md
```

브랜치 이름의 `/`만 `__`로 바꾼다. 기록의 첫 제목에는 원래 브랜치명을 남긴다. 원본 폴더명에 `%`가 있거나 이름이 `_metric`과 같거나 `-harness`로 끝나면 범주 이름과 충돌하지 않도록 변환한다. 경로를 직접 조립하지 않는다. 문서 링크에 필요한 인코딩은 링크 주소에만 적용한다.

`check`는 현재 미커밋 소스를 대조한다. 작업공간을 옮긴 뒤 이전 경로를 같은 원본으로 인정하려면 Git의 등록 정보와 연결된 작업 트리의 역참조가 일치해야 한다. 기록을 찾기 위해 Git 설정이나 원본 경로를 바꾸지 않는다.

### Verification

- [ ] `node --test scripts/__tests__/repository-scope.test.mjs scripts/__tests__/new-workflows.test.mjs`로 원본, 연결된 작업 트리, 설치본, 심볼릭 링크 경계를 확인한다.
- [ ] 플러그인 원본의 일반 기록과 하네스 기록을 `git check-ignore`로 확인한다. 같은 작업공간에 있는 다른 저장소의 경로와 지표가 분리되는지도 확인한다.
- [ ] 다른 경로에서 같은 원본과 브랜치를 지정했을 때 `node scripts/worklog.mjs path REPOSITORY BRANCH`의 경로를 대조한다.

## Alternatives Considered

각 작업 트리에 기록하면 코드와 함께 찾기 쉽지만 작업 트리를 제거할 때 기록도 잃을 수 있다. 설치본에 저장하면 업데이트할 때 별도의 이전 절차가 필요하다.
