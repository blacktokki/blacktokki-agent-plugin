# Blacktokki Agent Plugin

Git 저장소의 코드와 변경 이력을 바탕으로 구현 방안을 검토하고, 코드 리뷰와 주간 요약을 작성합니다. 원하는 스킬만 호출하면 결과를 채팅으로 받을 수 있습니다.

| 하고 싶은 일 | 사용할 스킬 | 확인할 수 있는 내용 |
| --- | --- | --- |
| 코드를 바꾸기 전에 대안 비교하기 | `$review-work-approach` | 기존 구현을 재사용할 수 있는지, 무엇을 바꿔야 하는지 |
| 변경한 코드에서 문제 찾기 | `$open-code-review-custom` | 기본 브랜치에 비해 새로 생기거나 악화된 문제와 재현 조건 |
| 이번 주 작업 공유하기 | `$make-weekly-summary` | 실제 변경 사항, 진행 상황, 검증 결과와 다음 작업 |

## 빠른 시작

### 최소 요구사항

- Git
- Node.js 24 (`npx` 포함)
- Agent Plugins 1.0을 지원하는 Codex

### 설치 방식 선택

여러 저장소에서 사용한다면 **사용자 단위 설치**를 권장합니다. 한 저장소에서만 사용하거나 TOML 설정 파일을 변경하지 않으려면 **저장소별 설치**를 선택하세요. 두 방식 모두 [GitHub 저장소](https://github.com/blacktokki/blacktokki-agent-plugin)에서 직접 가져옵니다.

#### 사용자 단위 설치 (기본)

```sh
npx plugins add blacktokki/blacktokki-agent-plugin --target codex
```

[plugins](https://github.com/vercel-labs/plugins)는 Codex 사용자 설정에 플러그인을 등록합니다. 사용자 `config.toml`이 변경되며 다른 저장소에서도 사용할 수 있습니다. 새 세션에서 `blacktokki-agent-plugin@blacktokki-agents`의 활성화 상태를 확인하세요.

#### 저장소별 설치

이 방식은 **아래 실행 명령으로 시작한 Codex CLI 세션**에서 플러그인을 활성화합니다. 평소처럼 여는 데스크톱 앱이나 IDE 세션은 자동으로 활성화되지 않습니다. 이전에 사용자 단위로 설치했다면 전역 활성화 상태가 그대로 적용됩니다.

1. 기존에 `.agents/skills/blacktokki-agent-plugin/`으로 설치했다면 해당 폴더를 스킬 검색 경로 밖에 백업하세요. 다른 스킬과 내려받은 외부 스킬은 그대로 두세요.
2. 신뢰하는 Git 저장소 루트에서 다음 두 명령을 순서대로 실행하세요.

```sh
npx giget@latest gh:blacktokki/blacktokki-agent-plugin .agents/plugins/blacktokki-agent-plugin/plugin
node .agents/plugins/blacktokki-agent-plugin/plugin/scripts/project-plugin.mjs --install
```

[giget](https://github.com/unjs/giget)는 `main` 브랜치의 압축본을 풉니다. 두 번째 명령은 [저장소 마켓플레이스](https://developers.openai.com/plugins/build/plugins#install-a-local-plugin-manually)인 `.agents/plugins/marketplace.json`에 플러그인을 등록하고 Codex에서 설치를 확인합니다. 기존 목록의 다른 플러그인은 보존합니다. 같은 이름으로 다른 경로가 등록돼 있으면 중단합니다.

결과에서 `installed`와 `enabled`가 `true`이고 `skills`가 `3`인지 확인하세요. `enabled`는 확인 중인 프로세스에만 적용됩니다. `sessionStart`가 `untrusted`이면 훅을 실행하기 전에 신뢰 검토가 필요합니다.

**이후 세션을 열 때마다** 같은 저장소에서 다음 명령을 실행하세요.

```sh
node .agents/plugins/blacktokki-agent-plugin/plugin/scripts/project-plugin.mjs
```

[실행 스크립트](scripts/project-plugin.mjs)는 `npx`로 공식 `@openai/codex@0.180.0`을 실행합니다. 설치와 실행 모두 이 저장소의 마켓플레이스와 활성화 옵션을 프로세스 인수로 전달합니다. 플러그인 설정을 사용자 또는 프로젝트 TOML에 쓰지 않습니다. Codex가 설치본을 사용자 캐시에 보관해도 다른 저장소에 자동으로 활성화되지는 않습니다. 플러그인 화면에서 별도로 설치하면 사용자 설정에 등록될 수 있습니다.

설치 파일을 개인 환경에만 두려면 `git rev-parse --git-path info/exclude`가 가리키는 파일에 `/.agents/plugins/blacktokki-agent-plugin/`을 추가하세요. 마켓플레이스 파일도 개인용으로 새로 만들었다면 `/.agents/plugins/marketplace.json`을 추가하세요. 팀이 관리하는 기존 마켓플레이스는 변경 내용을 검토한 뒤 공유하세요.

### 프로젝트에서 시작

선택한 방식으로 세션을 열고 `blacktokki-agent-plugin`에 내장 스킬 3개가 보이는지 확인하세요. [세션 시작 훅](hooks/hooks.json)의 명령을 검토하고 필요할 때 승인하세요. 내장 스킬은 훅을 승인하기 전에도 호출할 수 있습니다.

> `$review-work-approach` 이 저장소의 테스트 구조를 보고 새 기능을 검증할 때 기존 테스트 도구를 어떻게 활용할지 제안해 줘.

설치하거나 세션을 시작할 때는 외부 스킬을 받지 않습니다. 내장 스킬을 처음 사용할 때 에이전트가 [외부 스킬 4개](#프로젝트별-외부-스킬)를 현재 작업 트리의 `.agents/plugins/blacktokki-agent-plugin/skills/`에 준비합니다. 처음 내려받을 때는 GitHub 연결과 작업 트리 쓰기 권한이 필요합니다.

미리 준비하려면 프로젝트 루트에서 설치 방식에 맞는 명령을 실행하세요.

```sh
# 사용자 단위 설치 예시입니다. 1.1.0을 설치된 버전으로 바꾸세요.
node "${CODEX_HOME:-$HOME/.codex}/plugins/cache/blacktokki-agents/blacktokki-agent-plugin/1.1.0/scripts/ensure-skills.mjs" .
```

```sh
# 저장소별 설치
node .agents/plugins/blacktokki-agent-plugin/plugin/scripts/ensure-skills.mjs .
```

결과의 `path`는 각 스킬의 `SKILL.md` 경로이고 `installed`는 이번에 새로 설치했는지를 표시합니다. 플러그인 자체를 개발할 때는 원본 루트에서 `node scripts/ensure-skills.mjs .`를 실행하세요. 이때만 외부 스킬을 루트 `.gitignore`에서 제외한 `skills/<스킬명>/`에 둡니다.

## 일반적인 작업 흐름

**실선(→)**은 사용자가 명시적으로 요청한 작업을, **점선(⇢)**은 그 작업을 수행하면서 에이전트가 별도 요청 없이 진행하는 단계를 나타냅니다. `(외부)`는 [별도로 내려받는 스킬](#프로젝트별-외부-스킬)을 뜻합니다.

```mermaid
flowchart TB
    git[("Git·소스·테스트")]
    git --> approach["review-work-approach"]
    approach -.-> design["(외부) software-architecture"]
    approach -.-> adr["(외부) adr-skill"]
    approach --> implementation(["사용자가 요청한 소스 수정"])
    implementation -.-> adr
    adr --> decisions[("아키텍처 의사 결정 기록")]
    implementation --> review["open-code-review-custom"]
    review -.-> delegate["(외부) open-code-review-delegate"]
    implementation -.-> logs[("작업 기록")]
    logs -.-> weekly["make-weekly-summary"]
    decisions -.-> weekly
    git --> weekly
    git --> audit["(외부) harness-diagnostics"]
```

### 작업 방안 검토와 구현

> `$review-work-approach` 알림 발송은 성공했는데 큐에 완료 처리를 남기지 못하면 어떻게 돼? 기존 발송 이력을 쓰는 방법과 별도 중복 방지 키를 두는 방법을 비교해 줘.

코드와 테스트에서 이미 처리하는 실패 상황을 확인하고 두 방법의 장단점을 비교합니다. 관련 아키텍처 의사 결정 기록(ADR)이 있으면 기존 결정과 충돌하는지도 살펴봅니다. 기획안을 바탕으로 [개발 착수 가능성](skills/review-work-approach/references/development-readiness.md)도 판단할 수 있습니다.

소스 수정은 사용자가 요청한 범위에서 진행합니다. 검토를 생략하고 바로 구현을 요청할 수도 있습니다. 새 ADR은 사용자가 작성을 요청하거나 제안에 동의하면 기록합니다.

### 코드 리뷰

코드 리뷰를 사용하려면 [Open Code Review](https://github.com/alibaba/open-code-review)의 `ocr` CLI를 별도로 설치하세요. 설치 후 `ocr --version`으로 확인할 수 있습니다.

> `$open-code-review-custom` 현재 브랜치를 기본 브랜치와 비교해서 같은 알림이 두 번 발송될 수 있는 경로가 새로 생겼는지 확인해 줘.

작업 트리, 커밋, 브랜치 또는 PR을 지정할 수 있습니다. `ocr`가 검토할 파일과 규칙을 선별하고 에이전트가 변경 전후의 동작을 비교합니다. 이미 같은 조건에서 발생하던 문제는 제외하고, 새로 생기거나 영향이 커진 문제를 보고합니다.

### 주간 요약

> `$make-weekly-summary` 지난 7일간 내가 변경한 내용을 요약해 줘. 아직 커밋하지 않은 작업과 배포가 확인된 작업을 구분해 줘.

기간을 생략하면 한국 시간으로 오늘을 포함한 최근 7일을 사용합니다. 여러 저장소를 함께 보려면 경로와 작성자를 지정하세요. Git 이력과 [작업 기록](#작업-기록)을 대조하고, 관련 ADR은 변경 이유를 설명하는 데 활용합니다. 작업 기록이 없어도 Git에서 확인한 범위로 요약합니다. 커밋만으로 배포 여부를 단정하거나 작업 시간을 추정하지 않습니다.

## 프로젝트별 외부 스킬

| 외부 스킬 | 역할 |
| --- | --- |
| [software-architecture](https://github.com/edhahn/agent-skills) | 모듈 경계나 기술 선택처럼 설계가 달라지는 대안을 비교합니다. |
| [adr-skill](https://github.com/skillrecordings/adr-skill) | 프로젝트의 기존 설계 결정을 확인하고 요청한 결정을 문서로 남깁니다. |
| [open-code-review-delegate](https://github.com/alibaba/open-code-review) | 에이전트가 `ocr`로 검토 범위와 규칙을 확인하도록 돕습니다. |
| [harness-diagnostics](https://github.com/junh0328/harness-diagnostics) | 프로젝트의 에이전트 지침과 개발 환경을 점검합니다. |

[설치기](scripts/ensure-skills.mjs)는 [고정한 커밋](rules/external-skills.json)에서 현재 작업 트리에 없는 스킬만 받습니다. 기존 파일과 편집 내용은 보존하며 내려받은 코드를 설치 중에 실행하지 않습니다. 연결된 작업 트리도 각각 준비합니다.

외부 스킬은 에이전트의 스킬 목록에 표시되지 않을 수 있습니다. 세션 시작 훅을 승인했다면 “이 프로젝트를 harness-diagnostics로 진단해 줘”처럼 이름으로 요청할 수 있습니다. 훅을 승인하기 전에 외부 스킬만 사용하려면 [준비 명령](#프로젝트에서-시작)을 실행한 뒤 결과의 `path`를 에이전트에 알려 주세요.

## 작업 기록

브랜치별 작업 기록에 변경 이유와 검증 결과를 남기면 주간 요약에서 Git 이력과 함께 확인할 수 있습니다. 기록이 없어도 Git에서 확인한 내용으로 요약합니다.

### 기록 작성과 검증

플러그인 루트에서 `TARGET`에 작업 중인 Git 저장소의 경로를 지정하세요. 예시에서는 알림 발송 서비스의 `feature/retry-notifications` 브랜치를 사용합니다.

```sh
TARGET=../alerts-api
node scripts/worklog.mjs path "$TARGET"
```

결과의 `path`가 기록할 파일입니다. 이 명령은 경로만 알려 주므로 처음에는 해당 폴더와 파일을 만드세요. 같은 브랜치의 다음 작업은 기존 파일에 날짜별로 추가합니다.

<details>
<summary>알림 재시도 작업의 Markdown 기록 예시</summary>

```markdown
# Worklog: feature/retry-notifications

## 2026-12-21 완료된 알림의 중복 전송 방지

같은 알림을 다시 처리해도 발송 완료 이력이 있으면 전송을 건너뛴다.

### 변경 사항

- `src/send.mjs`에서 발송 전에 같은 알림 ID로 완료된 이력을 조회한다.
- `tests/send.test.mjs`에 완료된 작업의 재전달과 첫 발송 실패 후 재시도 사례를 추가했다.

### 검증 결과

- `node --test tests/send.test.mjs`로 두 경우를 확인했다. 같은 작업을 동시에 처리하는 경우는 검증하지 않았다.
```

</details>

파일을 저장한 뒤 첫 번째 명령으로 기록 형식을 검사하고, 두 번째 명령으로 미커밋 소스 파일이 변경 사항에 모두 기재됐는지 확인하세요.

```sh
node scripts/worklog.mjs validate "$TARGET"
node scripts/worklog.mjs check "$TARGET"
```

에이전트 지침과 개발 도구의 기록은 `path`와 `validate`에 `--harness`를 붙여 확인합니다. `check`는 두 범주를 함께 검사합니다. 자세한 형식과 검사 범위는 [작업 기록 작성과 검증](AGENTS.md#작업-기록-작성과-검증)에 있습니다.

프로젝트 기록은 Git 원본 저장소의 **상위 폴더**에 있는 `.blacktokki-agent-plugin/docs/worklogs/`에 저장합니다. 플러그인 자체를 개발할 때만 원본의 `docs/worklogs/`에 기록합니다. 예를 들어 플러그인의 `main` 브랜치 기록은 `docs/worklogs/blacktokki-agent-plugin/main.md`입니다. 같은 원본과 브랜치의 작업 트리는 [기록 파일을 공유](docs/decisions/2604-centralize-local-worklogs.md#decision)합니다. 두 위치 모두 로컬에서 관리하므로 다른 장비에 저장소를 복제해도 기록은 함께 내려오지 않습니다.

### 세션 자료와 개인정보

세션 시작 훅과 주간 요약은 세션 데이터베이스를 열지 않습니다. **작업 시간과 입력량을 기록할 때만** 아래 명령을 실행하세요. 같은 `worklogs/` 아래의 기록을 함께 갱신합니다. 여러 프로젝트가 기록 폴더를 공유하면 다른 프로젝트의 기록도 갱신될 수 있습니다. 플러그인 자체의 기록과 지표는 별도로 집계합니다.

```sh
node scripts/worklog.mjs metadata "$TARGET"
```

기본 자료 폴더는 `~/.codex/`입니다. 다른 자료만 읽으려면 `node scripts/worklog.mjs metadata "$TARGET" "/path/to/session-root"`처럼 마지막 인수를 지정하세요. 이 인수는 입력 자료의 범위만 바꿉니다.

- `sessions/`와 `archived_sessions/`의 일반 JSONL 파일과 자료 폴더 바로 아래의 SQLite 파일을 로컬에서 읽습니다. SQLite 조회에는 JSON 출력을 지원하는 `sqlite3`가 필요합니다.
- [날짜별 지표](docs/decisions/2605-preserve-daily-worklog-metrics.md#decision)에는 세션 수, 입력 건수와 크기, 파일 첨부 수, 실행 시간과 자료 상태가 포함됩니다. 집계기는 대화 원문, 첨부 내용과 세션 식별자를 결과 파일에 복사하거나 외부에 전송하지 않습니다.
- 작업 기록을 공유할 때는 직접 작성한 본문과 브랜치 이름도 확인하세요. [주간 요약의 집계 기준](skills/make-weekly-summary/SKILL.md#일자별-지표와-총합)에서 중복 처리와 부분 합계의 의미를 확인할 수 있습니다.

## 문제 해결

- **플러그인이 보이지 않으면** 사용자 단위 설치는 플러그인의 활성화 상태를 확인하세요. 저장소별 설치는 [설치 확인 명령](#저장소별-설치)을 `--install`과 함께 다시 실행하고, 성공하면 같은 명령에서 `--install`을 빼고 세션을 여세요.
- **버전을 갱신하려면** 사용자 단위 설치는 플러그인 관리 화면에서 갱신하세요. 저장소별 설치는 `.agents/plugins/blacktokki-agent-plugin/plugin/`만 다른 곳으로 옮겨 보관하고 두 설치 명령을 다시 실행하세요. 같은 상위 폴더의 `skills/`에는 외부 스킬이 있습니다.
- **외부 스킬 준비가 실패하면** [준비 명령](#프로젝트에서-시작)을 다시 실행하고 `errors`를 확인하세요. 심볼릭 링크나 이름이 맞지 않는 기존 폴더는 덮어쓰지 않습니다. 원본을 갱신하려면 로컬 편집을 백업하고 해당 스킬 폴더를 다른 위치로 옮긴 뒤 다시 준비하세요.
- **사용을 중단하려면** 사용자 단위 설치에서는 플러그인을 비활성화하고, 저장소별 설치에서는 실행 스크립트 없이 세션을 여세요. 등록까지 해제할 때는 `.agents/plugins/marketplace.json`에서 해당 플러그인 항목만 빼고 설치 폴더를 옮기세요. 다른 플러그인과 외부 스킬의 편집 내용은 보존하세요.

[Agent Plugins 1.0.0 매니페스트](plugin.json) · [변경 이력](CHANGELOG.md) · [플러그인 개발 지침](AGENTS.md) · [스킬 평가](evals/README.md)
