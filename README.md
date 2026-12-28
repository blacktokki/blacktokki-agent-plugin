# Blacktokki Agent Plugin

Codex에서 Git 저장소를 열고 구현 방안을 비교하거나, 변경한 코드를 리뷰하거나, 한 주의 작업을 정리할 수 있습니다. 원하는 스킬 하나만 골라 요청하세요. 결과는 채팅으로 받습니다.

| 하고 싶은 일 | 사용할 스킬 | 받을 수 있는 답변 |
| --- | --- | --- |
| 구현 전에 대안 비교하기 | `$review-work-approach` | 기존 코드를 재사용할 수 있는지, 각 방법에 어떤 위험이 있는지 |
| 변경한 코드에서 문제 찾기 | `$open-code-review-custom` | 새로 생기거나 악화된 문제, 재현 조건과 영향 |
| 이번 주 작업 공유하기 | `$make-weekly-summary` | 주요 변경, 날짜별 진행 상황, 검증 결과와 다음 작업 |

[설치](#설치-방식-선택) · [사용 예시](#일반적인-작업-흐름) · [프로젝트에 생기는 파일](#프로젝트에-생기는-파일) · [문제 해결](#문제-해결) · [플러그인 개발](#플러그인-개발)

## 빠른 시작

Git, Node.js 24(`npx` 포함), Agent Plugins 1.0을 지원하는 Codex가 필요합니다. 코드 리뷰를 사용한다면 [Open Code Review](https://github.com/alibaba/open-code-review)의 `ocr` CLI도 설치하고 `ocr --version`으로 확인하세요.

### 설치 방식 선택

여러 프로젝트에서 항상 사용하려면 **사용자 단위 설치**를 선택하세요. 특정 프로젝트나 여러 저장소를 담은 워크스페이스에서만 사용하려면 **저장소별 설치**를 선택하세요.

#### 사용자 단위 설치

```sh
npx plugins add blacktokki/blacktokki-agent-plugin --target codex
```

[설치 도구](https://github.com/vercel-labs/plugins)가 사용자 `config.toml`에 플러그인을 등록합니다. 이제 프로젝트에서 새 Codex 세션을 열고 [첫 요청](#첫-요청)을 보내세요.

#### 저장소별 설치

신뢰하는 Git 저장소의 루트 또는 여러 저장소를 담은 상위 폴더에서 다음 두 명령을 한 번 실행하세요. 상위 폴더가 Git으로 관리되지 않아도 됩니다. 사용자 단위로 사용하던 프로젝트에도 작업 기록이 있을 수 있습니다. 설치할 폴더가 이미 있다면 [저장소별 설치 갱신과 기록 복원](#저장소별-설치-갱신과-기록-복원)을 먼저 확인하세요.

```sh
npx giget@latest gh:blacktokki/blacktokki-agent-plugin .agents/plugins/blacktokki-agent-plugin
node .agents/plugins/blacktokki-agent-plugin/scripts/project-plugin.mjs --install
```

`linkedSkills`에 세 이름이 출력되면 설치한 폴더에서 **새 세션을 여세요.** 데스크톱 앱에서도 `$review-work-approach`, `$open-code-review-custom`, `$make-weekly-summary`를 바로 호출할 수 있습니다. 일반 세션에서는 플러그인이 설치한 프로젝트 스킬로 표시됩니다.

세션 시작 훅까지 사용하려면 설치한 폴더에서 다음 명령으로 CLI를 실행하세요.

```sh
node .agents/plugins/blacktokki-agent-plugin/scripts/project-plugin.mjs
```

이 명령은 `npx`로 `@openai/codex@0.180.0`을 실행하고 해당 CLI 세션에서만 플러그인을 켭니다. 이때는 `blacktokki-agent-plugin:`이 붙은 이름으로도 같은 스킬을 호출할 수 있습니다. `--install` 결과의 `installed`, `enabled`, `skills`는 이 CLI에서 확인한 값입니다. 사용자 설정과 기존 사용자 단위 설치는 그대로 유지됩니다.

로컬 작업 기록을 설치 캐시에서 제외하려면 위 실행 명령을 사용하세요. 플러그인 화면에서 원본 폴더를 직접 설치하면 작업 기록까지 복사될 수 있습니다.

### 첫 요청

새 세션에서 `$`를 입력하고 `Blacktokki`를 검색하면 **Blacktokki 작업 방안 검토**, **Blacktokki 코드 리뷰(OCR)**, **Blacktokki 주간 요약**을 찾을 수 있습니다. 호출 이름으로 다음과 같이 요청할 수도 있습니다.

> `$review-work-approach` 이 저장소에 새 기능을 추가한다면 어떤 테스트를 재사용할 수 있을까? 코드는 수정하지 말고 예를 들어 줘.

처음 사용할 때 [외부 스킬 4개](#프로젝트에-생기는-파일)를 준비하므로 npm과 GitHub 연결과 프로젝트 쓰기 권한이 필요합니다. 설치하거나 세션을 열 때는 다운로드하지 않습니다. 세션 시작 훅이 `untrusted`로 표시되면 [실행할 명령](hooks/hooks.json)을 검토한 뒤 승인할 수 있습니다. 승인 전에도 내장 스킬 3개를 사용할 수 있습니다.

## 일반적인 작업 흐름

### 내장 스킬과 외부 스킬이 함께 동작하는 과정

실선은 직접 요청하는 작업, 점선은 요청을 처리할 때 함께 진행할 수 있는 단계입니다. `(외부)`는 별도로 내려받는 스킬입니다.

```mermaid
---
config:
  htmlLabels: false
  flowchart:
    wrappingWidth: 320
    nodeSpacing: 24
---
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

### 구현 방안 비교하기

> `$review-work-approach` 알림을 보낸 직후 서버가 멈추면 재시도할 때 같은 알림이 또 나갈까? 기존 발송 이력을 쓰는 방법과 중복 방지 키를 추가하는 방법을 비교해 줘.

현재 코드와 테스트에서 실패 상황을 어떻게 처리하는지 확인하고 두 방법의 장단점을 설명합니다. 검토만 요청하면 소스는 그대로 유지됩니다. 구현할 방법을 정했다면 이어서 수정할 범위를 알려 주세요. 설계 결정을 문서로 남기려면 아키텍처 의사 결정 기록(ADR) 작성을 요청할 수 있습니다.

### 변경한 코드 리뷰하기

> `$open-code-review-custom` 현재 브랜치를 기본 브랜치와 비교해서 같은 알림이 두 번 발송될 수 있는 경로가 새로 생겼는지 확인해 줘.

커밋하지 않은 변경, 특정 커밋, 브랜치 또는 PR을 지정할 수 있습니다. 기본 브랜치와 비교해 이번 변경으로 생긴 문제와 영향이 커진 문제를 재현 조건과 함께 알려 줍니다.

### 한 주의 작업 정리하기

> `$make-weekly-summary` 지난 7일간 내가 변경한 내용을 요약해 줘. 아직 커밋하지 않은 작업과 배포가 확인된 작업을 구분해 줘.

기간을 생략하면 한국 시간으로 오늘을 포함한 최근 7일을 요약합니다. 여러 저장소를 함께 보려면 경로와 작성자를 알려 주세요. 작업 기록이 없어도 Git 이력으로 요약할 수 있습니다. 커밋만으로 배포 여부나 작업 시간을 추정하지 않습니다.

## 프로젝트에 생기는 파일

외부 스킬은 기본적으로 작업하는 저장소의 `.agents/skills/`에 설치됩니다. 여러 저장소의 상위 폴더에 플러그인을 등록하고 거기서 세션을 열면 해당 폴더의 스킬을 함께 사용합니다. 작업 기록은 대화를 시작한 워크스페이스에 모입니다. 같은 저장소를 다른 워크스페이스에서 열면 기록도 분리됩니다.

| 위치 | 용도 |
| --- | --- |
| `.agents/skills/<스킬명>` | 저장소별 설치는 내장 스킬 세 개를 각각 원본 폴더에 연결합니다. 외부 스킬은 첫 사용 때 없는 항목만 내려받습니다. |
| `.agents/plugins/blacktokki-agent-plugin/docs/worklogs/` | 워크스페이스 안에서 저장소와 브랜치별로 기록합니다. 두 저장소의 `main`에서 일하면 `repo-a/main.md`와 `repo-b/main.md`에 나뉩니다. `feature/login`의 파일명은 `feature__login.md`입니다. |
| `worklogs/_metric/` | [지표 갱신](#세션-자료와-개인정보)을 요청하면 저장소별 Markdown 상단의 YAML을 갱신하고 같은 브랜치의 활동을 중복 제거해 `main.json`처럼 브랜치당 한 파일에 저장합니다. |
| `.gitignore` | 저장소별 설치 또는 첫 사용 시 내장 스킬 연결, 외부 스킬 네 폴더, 작업 기록과 임시 폴더에 필요한 제외 규칙을 추가합니다. 연결된 작업 트리에서는 원본에도 기록 제외 규칙을 추가할 수 있습니다. 이미 추적 중인 파일은 계속 추적합니다. |

저장소별 설치는 `.agents/plugins/blacktokki-agent-plugin/`에 플러그인 본체를 두고 `.agents/plugins/marketplace.json`에 등록합니다.

<details>
<summary>설치 파일을 개인 환경에만 두기</summary>

대상 저장소에서 `git rev-parse --git-path info/exclude`로 개인용 제외 파일을 찾으세요. 설치 파일을 팀과 공유하지 않을 경우 그 파일에 `/.agents/plugins/blacktokki-agent-plugin/`을 추가하세요. 마켓플레이스 파일도 개인용으로 새로 만들었다면 `/.agents/plugins/marketplace.json`을 추가할 수 있습니다. 팀이 추적하는 마켓플레이스는 변경 내용을 검토하고 등록 해제 시 이 플러그인의 항목만 제거하세요.

</details>

<details>
<summary>내려받는 외부 스킬과 출처</summary>

| 외부 스킬 | 역할 |
| --- | --- |
| [software-architecture](https://github.com/edhahn/agent-skills) | 모듈 경계나 기술 선택처럼 설계가 달라지는 대안을 비교합니다. |
| [adr-skill](https://github.com/skillrecordings/adr-skill) | 프로젝트의 기존 설계 결정을 확인하고 요청한 결정을 문서로 남깁니다. |
| [open-code-review-delegate](https://github.com/alibaba/open-code-review) | 에이전트가 `ocr`로 검토 범위와 규칙을 확인하도록 돕습니다. |
| [harness-diagnostics](https://github.com/junh0328/harness-diagnostics) | 프로젝트의 에이전트 지침과 개발 환경을 점검합니다. |

`npx skills add`로 [지정된 버전](rules/external-skills.json)을 설치합니다. 임시 폴더에서 원본과 커밋을 확인한 뒤 누락된 스킬만 복사하므로 프로젝트의 `skills-lock.json`과 기존 편집은 유지됩니다. 설치 중에 외부 스킬의 코드를 실행하지 않습니다.

</details>

### 세션 자료와 개인정보
세션 시작과 주간 요약은 세션 데이터베이스를 열지 않습니다. 주간 요약은 저장된 지표만 사용합니다. 한 세션에서 두 저장소를 함께 수정했다면 두 저장소의 개별 수치를 더한 값이 통합 수치보다 클 수 있습니다. 통합 지표에 해당 날짜의 저장소 이름이 포함됩니다.
세션 시작과 주간 요약은 세션 데이터베이스를 열지 않습니다. 주간 요약은 이미 저장된 지표만 사용합니다.

작업 시간과 입력량 집계를 별도로 요청하면 기본적으로 `~/.codex/`의 세션 자료를 로컬에서 읽습니다. 집계기는 대화 원문, 첨부 내용, 세션 식별자를 결과에 복사하거나 외부로 전송하지 않습니다. 작업 기록을 공유하기 전에는 직접 작성한 본문과 브랜치 이름도 확인하세요.

## 저장소별 설치 갱신과 기록 복원

기존 파일은 자동으로 옮기지 않습니다. 저장소별 설치를 갱신할 때는 다음 순서로 진행하세요.

1. **백업하세요.** 기존 플러그인 폴더와 `docs/worklogs/`를 작업 트리 밖에 보관하세요. 예전 설치가 `.agents/skills/blacktokki-agent-plugin/`에 있다면 그 폴더도 스킬 검색 경로 밖으로 옮기세요.
2. **빈 경로에 [다시 설치](#저장소별-설치)하세요.** 기존 플러그인의 `skills/`에 직접 편집한 외부 스킬이 있다면 위 목록의 네 폴더 중 필요한 것만 첫 사용 전에 `.agents/skills/`로 옮기세요. 같은 이름의 폴더가 있으면 먼저 내용을 비교하세요.
3. **작업 기록을 복원하세요.** 백업한 Markdown을 워크스페이스의 `.agents/plugins/blacktokki-agent-plugin/docs/worklogs/<저장소명>/`에 넣으세요. 같은 이름의 파일이 있으면 내용을 먼저 비교하세요. `worklogs/_metric/`의 통합 JSON은 집계 대상과 날짜를 확인한 뒤 복원하세요.

## 문제 해결

- **내장 스킬이 보이지 않아요.** 사용자 단위 설치는 `blacktokki-agent-plugin@blacktokki-agents`가 켜져 있는지 확인하세요. 저장소별 설치는 설치한 폴더에서 [두 번째 명령](#저장소별-설치)을 `--install`과 함께 다시 실행해 빠진 연결을 복구하세요. 같은 이름의 폴더가 있으면 내용을 먼저 비교하세요. 새 세션에서도 표시되지 않으면 앱을 다시 시작하세요.
- **외부 스킬을 받지 못했어요.** `npx` 실행 여부와 npm, GitHub 연결과 쓰기 권한을 확인한 뒤 같은 요청을 다시 보내세요. 같은 이름의 폴더나 심볼릭 링크가 있다면 내용을 확인하고 백업하세요. 계속 실패하면 [외부 스킬 확인](#외부-스킬-확인)을 참고하세요.
- **업데이트하고 싶어요.** 사용자 단위 설치는 플러그인 관리 화면에서 갱신하세요. 저장소별 설치는 [백업과 재설치 절차](#저장소별-설치-갱신과-기록-복원)를 따르세요.
- **사용을 중단하고 싶어요.** 사용자 단위 설치는 플러그인을 끄세요. 저장소별 설치는 전용 CLI를 종료하고 `.agents/skills/` 아래에서 내장 스킬 세 개의 연결만 제거하세요. Windows에서는 정션, 그 외 환경에서는 심볼릭 링크인지 먼저 확인하세요. 원본 폴더와 작업 기록은 그대로 두세요.

## 플러그인 개발

Git과 Node.js 24(`npx` 포함)를 준비하고 [플러그인 저장소](https://github.com/blacktokki/blacktokki-agent-plugin)를 복제하세요. 저장소 루트에서 원본을 바로 실행할 수 있습니다.

```sh
node scripts/project-plugin.mjs --install
node scripts/project-plugin.mjs
```

첫 명령은 내장 스킬 3개와 세션 시작 훅 1개가 등록됐는지 확인합니다. 훅 실행 승인은 별도입니다. 두 번째 명령은 개발 중인 플러그인을 켠 상태로 새 세션을 엽니다.

| 변경하려는 기능 | 먼저 볼 파일 |
| --- | --- |
| 이름, 버전, 설치 경로 | [매니페스트](plugin.json), [사용자 단위 목록](marketplace.json), [저장소별 목록](.agents/plugins/marketplace.json) |
| 작업 방안 검토 | [검토 지침](skills/review-work-approach/SKILL.md), [개발 착수 검토 기준](skills/review-work-approach/references/development-readiness.md) |
| 코드 리뷰 | [리뷰 대상과 문제 선별 기준](skills/open-code-review-custom/SKILL.md) |
| 주간 요약 | [근거와 집계 기준](skills/make-weekly-summary/SKILL.md), [작업 기록 작성과 검증](AGENTS.md#작업-기록-작성과-검증) |
| 외부 스킬 설치 | [고정 버전](rules/external-skills.json), [설치기](scripts/lib/project-skills.mjs), [제외 규칙](scripts/lib/project-data.mjs) |

### 테스트

저장소 루트에서 실행하세요.

```sh
node scripts/check-public-files.mjs
node --test scripts/__tests__/*.test.mjs
node scripts/evaluate-harness.mjs check
```

- 공개 파일의 경로와 본문에서 민감정보를 검사합니다. 별도 검사어를 지정하지 않으면 해당 검사만 생략합니다.
- 설치 테스트는 임시 Git 저장소에서 `npx skills`의 동작을 모의합니다. 세션 DB 테스트에는 JSON 출력을 지원하는 `sqlite3`가 필요하며 CI에서는 해당 테스트를 생략합니다.
- 마지막 명령은 [평가 사례](evals/README.md#실행-방법)의 구조를 확인합니다. 스킬 지침을 바꿨다면 실제 응답에서도 근거와 누락을 확인하세요.

### 외부 스킬 확인

[세션 시작 훅](hooks/hooks.json)은 작업 기록을 둘 워크스페이스와 준비할 스킬을 안내합니다. 새 테스트 저장소에서 [첫 요청](#첫-요청)을 보낸 뒤 `.agents/skills/`에 외부 스킬 네 개가 생겼는지 확인하세요. [수동 준비 절차](AGENTS.md#외부-스킬-준비)를 다시 실행하면 기존 편집을 유지하고 누락된 스킬만 복원합니다. 고정 버전을 변경했다면 새 작업 트리에서 실제 `npx skills` 설치를 확인하세요. 여러 저장소를 담은 상위 폴더에 설치했다면 하위 저장소마다 스킬이 다시 생기지 않는지 확인하세요.

### 저장소별 설치와 배포 범위

[저장소별 설치](#저장소별-설치)는 [giget](https://github.com/unjs/giget)으로 `main`의 압축본을 풉니다. [실행 스크립트](scripts/project-plugin.mjs)는 `.agents/plugins/marketplace.json`에 설치 경로를 등록합니다. 개발 원본은 `./`를 사용합니다. CLI는 배포 파일의 내용이 바뀌면 같은 버전에서도 새 캐시를 사용합니다. 작업 기록이나 외부 스킬을 편집해도 캐시는 바뀌지 않습니다. 이전 경로의 마지막 `/plugin`은 설치 시 제거하며 다른 항목은 유지합니다. 같은 이름이 다른 경로를 가리키면 설치를 중단합니다.

배포 파일이 빠졌다면 두 단계를 확인하세요.

1. [압축본 제외 규칙](.gitattributes)으로 개발 문서와 테스트를 제외합니다. 내장 스킬이 참조하는 자료는 압축본에 포함돼야 합니다.
2. 실행 스크립트는 매니페스트, 내장 스킬, 훅, 실행 코드, 규칙과 설계 결정 문서만 임시 마켓플레이스에 복사합니다. 이름 끝에 `-runtime-`과 배포 파일의 해시 일부를 붙여 원본과 구분하고 실행이 끝나면 임시 폴더를 정리합니다.

[설계 결정](docs/decisions/README.md) · [변경 이력](CHANGELOG.md) · [에이전트 개발 지침](AGENTS.md)
