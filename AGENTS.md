# AGENTS.md - Blacktokki Agent Plugin을 위한 개발 지침

## 우선 참조 문서
1. 설치와 사용법은 [README.md](README.md), 개발 환경과 테스트는 [플러그인 개발](README.md#플러그인-개발)을 확인한다. 공용 코드와 기록의 소유 범위는 [설계 결정](docs/decisions/README.md)을 따른다.
2. 스킬의 판단 기준은 해당 `SKILL.md`에서, 실패 사례의 분류와 채점 방법은 [평가 안내](evals/README.md)에서 확인한다.

## 기본 프로젝트 구조
### 소유 범위
1. `skills/`에는 내장 스킬 3개와 각 스킬의 전용 자료를 커밋한다. 외부 스킬 4개는 `.agents/skills/`에 내려받고 루트 `.gitignore`에서 개별적으로 제외한다.
2. 사용처의 저장소 목록, 조직별 지침, 서비스 인증과 MCP 설정은 가져오지 않는다.
3. 내장 스킬의 결과는 채팅에서 제공한다. 작업 결과를 외부에 게시하거나 Git 인덱스·커밋·브랜치·원격 저장소·배포 상태를 바꾸지 않는다.
### 플러그인과 설치 (`plugin.json`, `marketplace.json`)
1. 루트 `plugin.json`은 Agent Plugins 1.0.0 명세를 따른다. 플러그인 이름, 버전과 표시 정보는 이 파일에서 관리한다.
2. 사용자 단위 설치 경로는 `marketplace.json`과 `.agents/plugins/marketplace.json`에 지정한다. 배포 파일 범위는 `.gitattributes`에서 관리하고 `scripts/__tests__/distribution.test.mjs`로 검증한다.

## 세부 프로젝트 구조
### 내장 스킬 (`skills/<스킬명>/SKILL.md`)
1. 실행 지침·판단 기준·호출 예시는 `SKILL.md`, 표시 정보는 `agents/openai.yaml`, 보조 자료는 `references/`에 둔다. 배포본에서는 개발 전용 문서를 참조하지 않는다.
### 외부 스킬 (`rules/external-skills.json`)
1. 원본과 고정 커밋은 [외부 스킬 갱신](#외부-스킬-갱신) 절차에 따라 관리한다. `scripts/ensure-skills.mjs`는 `scripts/lib/project-skills.mjs`와 `scripts/lib/project-data.mjs`로 설치 경로와 대상을 결정한다.
### Git과 작업 기록 (`scripts/`)
1. Git 원본과 작업 트리는 `scripts/lib/repositories.mjs`에서 판별한다. 변경 전후 상태는 `scripts/snapshot-repository.mjs`로 확인한다.
2. [작업 기록 명령](scripts/worklog.mjs)은 기록 경로를 결정하고 내용을 검증한다. 지표 집계는 `scripts/worklog-metadata.mjs`, `scripts/worklog-integration.mjs`, `scripts/lib/worklog-lib.mjs`에서 처리한다.
### 작업 기록 MCP (`write-worklog`)
1. `mcp.json`에 등록한 `scripts/worklog-mcp.mjs`에서 [일반 소스 수정의 기록 절차](README.md#일반-소스-수정도-작업-기록에-남기기)를 `instructions`로 전달한다. `worklog_path`와 `worklog_check`만 제공하고 `scripts/__tests__/worklog-mcp.test.mjs`로 검사한다.
2. 두 도구에 `workspace`로 세션 시작 폴더의 절대 경로를 지정한다. `repository`는 실제 수정한 작업 트리의 절대 경로나 `workspace` 기준 상대 경로이며 생략하면 `workspace`를 사용한다.
3. `worklog_path`의 `path`에 에이전트가 직접 수정한 내용만 기록한 뒤 `worklog_check`로 기록의 유효성과 미커밋 소스의 누락을 함께 검사한다. 타인의 변경을 구분하고 기록 누락이나 검사 실패·생략 사유를 보고한다.
### 규칙과 평가 (`rules/`, `evals/`)
1. 민감정보 분류는 `rules/redaction.json`, 의미 평가 분류는 `rules/evaluation-taxonomy.json`에서 관리한다. 가상 입력으로 재현한 사례를 `evals/cases/`에 두고 `scripts/evaluate-harness.mjs`로 검증·채점한다.

## 구현 원칙
### Node.js
1. 공용 및 스킬별 스크립트는 별도 Python 의존성 없이 `Node.js 24` 기준의 `.mjs`로 작성한다. 공개 함수의 입력, 출력과 오류 조건은 `JSDoc`으로 설명한다.
### 실행 범위
1. scheduler·재시도·checkpoint와 실행 제어 상태는 플러그인 범위에서 제외한다. 외부 평가 모델을 직접 실행하거나 실행·피드백 로그를 저장하지 않는다.
2. 주간 요약은 기존 기록과 지표만 읽는다. 기록 작성과 [세션 지표 갱신](#지표-갱신-결과-확인)은 별도 작업으로 수행한다.

## Andrej Karpathy Skills
### 구현 전 판단
1. 사용자 지정 경로나 현재 작업 트리에서 원본 Git 저장소 범위를 확인한다. 소스는 실제 작업 트리에서 읽는다.
2. 구조나 저장 경계를 바꾸면 작업 전·후에 하네스 엔지니어링 타당성 검토를 수행한다. 변경 전에는 확인한 문제와 기대 결과를 밝히고 변경 후에는 근거 품질·검증 가능성·사용자 통제에 미치는 영향을 확인한다.
### 단순성 우선
1. 한 스킬의 전용 구현은 해당 스킬 폴더에 둔다. 둘 이상이 공유하는 코드만 `scripts/`와 `scripts/lib/`에 둔다.
2. 문맥 의존 의미 판단은 스킬·정책에, 결정적 형식과 안전 경계는 규칙·스크립트에 둔다.
### 최소 범위 수정
1. 검토와 요약만 요청받으면 대상 소스를 변경하지 않는다. 구현을 요청받으면 해당 범위에서만 수정한다.
### 목표 기반 검증
1. 의미 회귀는 `evals/`에 두고 개별 판단 실패는 `EVAL_ONLY`에서 시작한다. 반복된 판단 오류는 스킬에, 기계적으로 재현할 수 있는 위반은 검증 코드에 반영한다.
2. [완료 확인](#완료-확인)에서 실제 결과를 기대한 동작과 대조한다. 생략하거나 실패한 검증은 이유와 남은 위험을 밝힌다.

## 외부 스킬 준비
### 실행 시점과 위치
1. 내장 스킬을 처음 사용하거나 사용자가 준비를 요청할 때만 `npx skills add`로 누락된 스킬을 설치한다. 플러그인 설치, 세션 시작과 작업 기록 도구 호출 시에는 내려받지 않는다.
2. 기본 설치 위치는 현재 작업 트리의 `.agents/skills/`다. Git 작업 트리 밖의 상위 폴더에서 세션을 시작하면 하위 저장소들이 상위 폴더의 외부 스킬을 공유한다.
3. `<PLUGIN_ROOT>`는 현재 읽은 `SKILL.md`의 실제 디렉터리에서 두 단계 위로 정한다. 사용자 설치 캐시의 경로나 버전 문자열을 고정하지 않는다.
4. 사용자 설치본은 `node "<PLUGIN_ROOT>/scripts/ensure-skills.mjs" REPOSITORY --workspace WORKSPACE`로 준비한다. `REPOSITORY`에는 실제 작업 트리를, `WORKSPACE`에는 세션을 시작한 루트를 지정한다.
5. 개발 원본에서는 `node scripts/ensure-skills.mjs .`로 준비한다.
### 설치 결과
1. 준비 명령은 외부 스킬 네 폴더와 임시 폴더, 작업 기록과 통합 지표를 각각 관리하는 작업 트리의 `.gitignore`에 누락된 규칙을 추가한다. 하위 작업공간의 상대 경로와 연결된 작업 트리의 Git 원본에 적용할 기본 규칙도 포함한다.
2. 기존 Git 추적 상태와 `skills-lock.json`을 유지한다. 경로가 충돌하거나 사용자가 편집한 파일은 덮어쓰지 않는다.
3. 결과의 `skills`에서 이름별 `path`는 검증한 `SKILL.md`이며 목록을 새로 불러오기 전에도 읽을 수 있다. `installed`가 `true`이면 이번에 설치했고 `false`이면 기존 설치를 재사용했다.
4. `errors`와 준비된 스킬을 함께 확인한다. 현재 작업공간의 기록 보호 오류가 있어도 정상 스킬은 사용할 수 있으며 기록을 쓰기 전에 제외 규칙과 추적 상태를 확인한다.

## 외부 스킬 갱신
1. 외부 스킬의 원본, 라이선스, 전체 커밋 해시와 디렉터리를 확인한다. 외부 스킬 본문을 배포본에 넣지 않는다.
2. `scripts/worklog.mjs`의 `SOURCE_FILE_PATTERN`에 맞는 파일은 고정 커밋의 바이트로 SHA-256을 계산해 `sourceSha256`에 스킬 기준 상대 경로별로 기록한다. [작업 기록 검사](#작업-기록-작성과-검증)에서 설치 원본과 편집한 파일을 구분하는 근거다.
3. 설치기는 빈 임시 폴더에서 스킬별로 `npx --yes --ignore-scripts skills@1.12.2 add URL --skill NAME --agent universal --project --copy --yes --json`을 실행한다. `URL`은 `https://github.com/<원본>/tree/<고정 커밋>`에 필요한 하위 경로를 붙이고 `NAME`은 고정 목록의 이름을 쓴다.
4. 임시 `skills-lock.json`의 원본, 커밋, 스킬 경로와 복사 방식을 확인한다. `includeLicense` 스킬에 누락된 루트 `LICENSE`는 같은 커밋에서 가져온다.
5. 일반 파일·디렉터리와 `SKILL.md`의 이름을 검증한 폴더만 옮기고 받은 코드를 실행하지 않는다. `software-architecture`는 새로 설치할 때 독립적인 자동 호출을 끄고 설계 검토에 필요할 때 읽는다.

## 작업 기록 작성과 검증
### 작업공간과 저장소
1. 기록 명령은 플러그인 루트에서 실행하며 `REPOSITORY`에 대상 Git 작업 트리나 하위 폴더를 지정한다. 디렉터리를 옮겨도 `WORKSPACE`는 세션을 시작한 작업공간의 절대 경로로 고정한다.
2. 작업공간은 Git 저장소가 아니어도 되며 여러 루트가 열려 있으면 해당 세션의 프로젝트 루트를 사용한다. CLI에서는 `--workspace`, `BLACKTOKKI_WORKSPACE` 환경 변수, 명령 실행 경로 순으로 적용한다.
3. 같은 작업공간의 같은 Git 원본과 브랜치는 `WORKSPACE/.agents/plugins/blacktokki-agent-plugin/data/worklogs/<저장소명>/<브랜치>.md`를 공유한다. 여러 저장소나 브랜치를 수정하면 각 파일에 해당 변경을 기록한다.
4. 처음 쓰기 전에 `data/worklogs/`와 `data/metric/` 각각에서 가장 가까운 Git 작업 트리를 찾아 `git check-ignore`로 폴더와 작성할 Markdown·JSON 파일이 모두 제외됐는지 확인한다. [외부 스킬 준비](#외부-스킬-준비) 전에는 두 폴더의 제외 규칙만 보완하고 이미 추적 중인 파일이 있으면 쓰기를 중단해 알린다.
### 경로 조회와 작성
1. `node scripts/worklog.mjs path REPOSITORY --workspace WORKSPACE`는 파일을 만들지 않고 작성할 경로를 반환한다. `detached HEAD`에서 기존 기록을 찾을 때는 `path`와 `validate`에서 저장소 경로 뒤에 브랜치 이름을 지정한다.
2. 저장소별 폴더가 Git 원본의 같은 기록 폴더를 직접 가리키는 심볼릭 링크이면 `path`는 원본의 실경로를 반환한다. 원본에서도 Git 제외 여부를 확인하고 원본 쪽 `data/worklogs/`를 기준으로 문서 링크를 검증한다.
3. 첫 제목은 `# Worklog: <원래 브랜치명>`으로 작성한다. `## YYYY-MM-DD <작업명>`과 요약 한두 문장을 추가하고 실행 순서가 중요할 때만 `### 사용 흐름`을 덧붙인다.
4. [작업 기록 예시](#작업-기록-예시)처럼 `### 변경 사항`에 저장소 기준 상대 경로를 백틱으로 감싸고 무엇을 바꿨는지 적는다. 제품 코드, 테스트, 에이전트 지침과 개발 도구의 변경을 함께 기록한다.
5. `### 검증 결과`에는 명령과 관측 결과, 생략 사유와 남은 위험을 적는다. 기록에 고객 식별자, 내부 주소, 이메일, IP와 인증 정보를 넣지 않는다.
### 기록 검사
1. `node scripts/worklog.mjs validate REPOSITORY --workspace WORKSPACE`로 제목, 날짜, 필수 내용, 민감정보와 [문서 링크](#문서-본문-연결)를 검사한다. 커밋한 변경이나 Markdown만 있어 `check`가 `SKIPPED`를 반환해도 `validate`는 실행한다.
2. `node scripts/worklog.mjs check REPOSITORY --workspace WORKSPACE`는 현재 브랜치 전체의 미커밋 소스와 기록을 대조한다. 스테이징 여부와 무관하게 `SOURCE_FILE_PATTERN`에 맞는 파일을 검사하며 Git이 무시하지 않는 미추적 소스도 포함한다.
3. Git에서 제외한 외부 스킬은 미추적 소스 대조에서 뺀다. 제외 규칙이 없으면 고정 원본과 일치하는 파일만 추가로 제외하며 스테이징한 파일은 검사한다.

### 작업 기록 예시
1. `../alerts-api`의 `feature/retry-notifications` 브랜치에서 `node scripts/worklog.mjs path ../alerts-api --workspace WORKSPACE`로 경로를 확인한다. `data/worklogs/alerts-api/feature__retry-notifications.md`의 첫 항목은 아래와 같이 작성한다.
2. 저장 후 `node scripts/worklog.mjs validate ../alerts-api --workspace WORKSPACE`와 `node scripts/worklog.mjs check ../alerts-api --workspace WORKSPACE`를 실행한다.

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

### 지표 갱신 결과 확인
1. 사용자가 지표 갱신을 별도로 요청한 경우에만 [세션 자료와 개인정보](README.md#세션-자료와-개인정보)에 따라 작업공간과 자료 폴더를 확인한다. 세션 시작과 주간 요약에서는 실행하지 않는다.
2. `node scripts/worklog.mjs metadata REPOSITORY --workspace WORKSPACE`는 작업공간에 기록이 있는 원본들을 함께 처리한다. Git 저장소가 아닌 작업공간도 `REPOSITORY`에 `WORKSPACE` 자체를 지정할 수 있다.
3. `node scripts/worklog.mjs metadata REPOSITORY SESSION_ROOT --workspace WORKSPACE --repo OTHER_REPOSITORY`로 자료 폴더와 외부 원본을 지정한다. `SESSION_ROOT` 직속 SQLite 파일과 `sessions/`·`archived_sessions/`의 일반 JSONL 파일을 로컬에서 읽으며 SQLite 조회에는 JSON 출력을 지원하는 `sqlite3`가 필요하다.
4. 작업공간 자체와 바로 아래에서 확인할 수 없는 원본은 `--workspace`를 유지하고 `--repo 경로`를 반복해 지정한다. 원본을 확인할 수 없거나 명시한 서로 다른 원본의 이름이 같으면 중단한다.
5. 개별 수치는 원본 Markdown의 YAML에, 날짜별 저장소 목록과 중복 제거한 수치는 작업공간의 `WORKSPACE/.agents/plugins/blacktokki-agent-plugin/data/metric/<브랜치>.json`에 저장한다. [주간 요약 집계 기준](skills/make-weekly-summary/SKILL.md#일자별-지표와-총합)에 따라 여러 브랜치의 전체 수치는 그날 파일명순 첫 JSON의 `worklog_metrics.workspace_totals`에 한 번만 둔다.
6. `files`와 `dates`에서 처리한 문서와 날짜 수를, `data_completeness`에서 자료 상태별 집계를 확인한다. 기록이 없으면 빈 폴더도 만들지 않는다.
7. 오류가 나면 `diagnostics`와 [지표 보존 조건](docs/decisions/2607-measure-concurrent-sessions.md#decision)을 확인한다. 잠금 실패 시 경로와 다른 프로세스의 쓰기 여부를 확인하고 대기 중 새 원본의 잠금이 필요해져 중단되면 갱신을 다시 실행한다.

## 문서 본문 연결
### 연결할 문서와 표현 찾기
1. 설계 결정이나 작업 기록에는 결정 이유, 동작 조건, 구현 배경을 가장 직접적으로 설명하는 문단을 연결한다. 같은 함수를 수정했어도 재시도 횟수를 바꾼 기록은 중복 발송 방지 키를 선택한 이유를 설명하지 못한다.
2. 작업 기록의 로컬 `.agents/plugins/blacktokki-agent-plugin/data/worklogs/`와 개발 원본의 공개 `docs/`는 별도 문서 루트다. 같은 루트 안에서만 상대 링크를 만들고 공개 문서에서 로컬 기록을 참조하지 않는다.
3. 해당 루트의 모든 문서에서 제목과 본문, 기존 링크의 표시명과 목적지를 대조한다. 사용자가 열거하지 않은 표현도 포함하며 표시명을 바꿀 때는 기존 표현과 새 표현을 모두 확인한다.
4. 같은 표시명의 목적지가 여럿이면 본문과 앵커를 읽고 뜻이 일치할 때만 연결한다. 단어 일치나 같은 파일의 연속 수정만으로 판단하기 어려우면 평문으로 둔다.
5. 첫 `H2` 앞의 서두와 각 `H2`를 별도 항목으로 보고 제목부터 본문 순으로 키워드별 첫 언급에 연결한다. 제목에만 나온 표현도 포함한다.
6. 같은 항목에 같은 키워드의 유효한 링크가 있으면 위치를 유지하고 추가하지 않는다. 목적지가 같아도 표시명이 다르면 따로 판단한다.
7. 현재 항목으로 돌아오는 링크는 표시 문구만 남기고 같은 파일의 다른 항목에는 연결할 수 있다. 긴 식별자의 일부나 기존 링크 안에 다시 링크를 만들지 않는다.
### 경로와 제목 보존
1. 문서 전체는 `[표시명](상대경로.md)`, 특정 제목은 `[표시명](상대경로.md#제목-앵커)`, 같은 문서의 다른 항목은 `[표시명](#제목-앵커)`로 연결한다. 기존 링크도 삽입 문서에서 상대 경로를 다시 계산한다.
2. 파일명은 유지하고 링크 주소의 `%`, `#`, `(`, `)`는 각각 `%25`, `%23`, `%28`, `%29`로 인코딩한다. 제목 앵커는 소문자로 바꾸고 문장부호를 제거한 뒤 공백을 `-`로 바꾸며 중복 제목에 `-1`, `-2` 순으로 붙인다.
3. 링크 없는 ADR 번호는 실제 소속을 확인해 `소속명/ADR-번호`로 쓰고 링크가 있으면 기존 표시명을 유지한다. 제목에 소속명을 보완하면 들어오는 링크의 앵커도 검사한다.
4. 사용자 요청에 따른 명칭 변경과 ADR 소속명 보완 외에는 원문의 표현과 순서, 제목, 날짜, 지표, YAML, 코드와 명령을 유지한다. 문서 루트 밖의 로컬 링크는 표시명만 남기고 별도 용어집이나 관련 기록 절을 만들지 않는다.
5. 코드 예시, 이미지, 외부 URL, 깨진 링크는 재사용 근거에서 제외한다. 링크 자체로 업무의 동일성이나 지표 중복을 판단하지 않는다.
### 검증과 보고
1. `scripts/worklog.mjs`의 `validateDocsLinks(content, path, docsRoot)`에 실제 본문, 절대 파일 경로와 문서 루트를 전달한다. 로컬 기록은 해당 작업공간에서 같은 검사를 사용하는 `worklog.mjs validate`와 `check`로 확인한다.
2. 구조 검사에서는 인라인·참조형 링크, 목록·인용 안의 링크, 괄호와 설명이 있는 목적지의 경계, 실제 파일, 심볼릭 링크와 Markdown 제목 앵커를 확인한다. 절대경로, `file:` URL, 지원하지 않는 HTML·중첩 링크와 해석할 수 없는 구문은 오류로 처리한다.
3. 의미 검토에서는 대상 문단을 직접 읽고 동명 표현, 이미 연결한 항목과 연결이 필요한 첫 언급을 구분한다. 구조 검사만으로 의미나 전체 누락 여부를 판정하지 않는다.
4. 실행한 명령과 검사한 문서·링크 수를 보고한다. 검토한 키워드와 문서 범위, 실제 응답과 수동 사례의 확인 여부, 확인하지 못한 범위도 밝힌다.

## 공개 파일과 변경 이력
### 공개 범위
1. Git이 무시하지 않는 경로와 본문에서 실제 사용처의 이름·별칭·조직 식별자·고유 업무 용어를 제외한다. 숨김 파일, 이력, ADR, 예시, 테스트와 검사 코드도 포함하며 식별자를 분할하거나 인코딩해 넣지 않는다.
2. 다른 저장소의 커밋 식별자, 내부 주소, 개인 정보, 인증 정보, 대화 원문과 로컬 기록을 싣지 않는다. 가상 사례는 요청한 동작과 결과가 달라지는 조건을 설명한다.
### 사용자 안내 (`README.md`)
1. 설치, 사용 예시와 프로젝트에 미치는 영향을 설명하고 개발 환경·테스트·배포 구조는 `플러그인 개발`에 모은다. 에이전트의 개발·기록 절차는 `AGENTS.md`에 둔다.
2. 스킬 추가·삭제, 입출력·의존 관계·수행 순서 변경 시 [일반적인 작업 흐름](README.md#일반적인-작업-흐름)과 Mermaid를 함께 갱신한다. 스킬은 `name`을 한 줄로 쓴 사각형으로 표시하고 외부 스킬은 `(외부) 스킬명`으로 쓴다.
3. 사용자가 요청한 작업은 실선, 그 범위에서 에이전트가 진행하는 단계는 점선으로 잇고 화살표에 문구를 넣지 않는다. `MCP`를 이용한 기록 절차는 하위 프로세스 기호로 표시한다.
### 변경 이력 (`CHANGELOG.md`)
1. 지침·스킬·규칙·코드·테스트·설정·문서를 변경하면 같은 작업에서 날짜, 변경 이유와 실제 검증 결과를 기록한다. 독립 배포 이후 이력의 사실관계를 유지한다.

## 완료 확인
### 공통 검사
1. Git과 Node.js 24 환경에서 플러그인 루트로 이동한다. `node scripts/check-public-files.mjs`, `node --test scripts/__tests__/*.test.mjs`, `node scripts/evaluate-harness.mjs check`를 차례로 실행한다.
2. 공개 CI는 테스트 전에 추적 파일과 무시하지 않는 새 파일의 경로와 본문에서 개인 키, 인증 정보, 이메일, IP와 사용자 홈 경로 등을 검사한다. 심볼릭 링크는 대상 문자열만 검사하며 과거 이력과 문맥에 의존하는 기밀은 별도로 검토한다.
3. 로컬 사용처 검사어는 `../.blacktokki-agent-plugin/private-terms.txt` 또는 `PLUGIN_PRIVATE_TERMS`에 한 줄씩 두고 없으면 해당 검사를 건너뛴다. 비공개 검사어는 플러그인 밖에서 관리하고 공개 CI나 외부 기여자에게 제공하지 않는다.
### 설치와 스킬
1. 임시 프로젝트와 모의 `npx skills`로 경로 충돌, 편집 보존, 다운로드 실패와 재실행을 검사한다. CI는 SQLite CLI가 필요한 일부 테스트를 건너뛴다.
2. 진단 스킬 자체는 설치한 프로젝트에서 해당 스킬의 `.nvmrc`가 지정한 Node.js 20으로 `bash <스킬 설치 경로>/harness-diagnostics/scripts/self-audit.sh`를 실행해 확인한다.
3. 스킬을 변경하면 실제 호출 경로, 매니페스트, 사용 흐름, 평가 자료와 격리한 설치본을 대조하고 결과가 대상 작업 트리의 올바른 위치에 생기는지 확인한다. [평가 방법](evals/README.md#실행-방법)에 따라 구조 검사와 실제 응답 평가를 구분하고 중복·정보 과잉을 점검한다.
### 완료 응답
1. 하네스 엔지니어링 판정은 `타당`, `조건부 타당`, `부적합` 중 하나로 현재 채팅의 완료 응답으로만 보고한다. 해결한 문제, 수정 위치, 검증 근거, 실행 경계와 남은 위험을 요약한다.

## 릴리스 확인
1. `plugin.json`의 `version`, 변경 이력과 릴리스 태그(`v`와 버전 번호)가 일치하는지 확인한다. 외부 스킬의 고정 커밋과 라이선스도 확인한다.
2. 공개할 파일과 과거 이력을 검토하고 [완료 확인](#완료-확인)의 검사를 실행한다. 관리자 로컬 환경의 `node --test scripts/__tests__/portability.test.mjs` 결과에서 검사 대상 파일 수와 사용처 검사 생략 여부를 확인한다.
3. 배포 주소와 태그가 확정되면 [설치 예시](README.md#사용자-단위-설치)를 실제 주소와 대조한다. `npx plugins`가 읽는 루트 `marketplace.json`의 문자열 경로와 `.agents/plugins/marketplace.json`의 로컬 경로가 같은 매니페스트를 가리키는지 확인한다.
4. [배포 전 사용자 설치 검증](README.md#배포-전-사용자-설치-검증)에서는 임시 홈에 마켓플레이스 원본이나 로컬 기록이 섞이지 않도록 배포 파일만 설치한다. 개발 원본과 별도 저장소에서 같은 설치본의 내장 스킬 3개와 작업 기록 MCP의 초기 지침을 확인한다.
5. 프로젝트별 설정과 내장 스킬 링크가 생기지 않아야 한다. 설치 캐시에는 작업 기록과 외부 스킬을 포함하지 않는다.
6. 개발 원본과 사용처에서 첫 사용 시 `.agents/skills/`에 외부 스킬 4개가 생기고 Git에서 제외되는지 검사한다. 재실행은 누락 항목만 복구하고 기존 편집과 기록은 보존해야 한다.

## AGENTS.md 수정 원칙
1. 기존 내용을 수정할 때는 불필요한 변경을 최소화한다.
2. 기존 헤더 제목은 가능한 한 수정하지 않는다.
3. 코딩 에이전트 또는 LLM이 기본적으로 숙지하고 있는 항목은 추가하지 않는다.
4. 다른 항목에서 이미 언급한 내용은 추가하지 않는다.
5. 소스 코드와 패키지 경로, 그 외 강조할 키워드는 인라인 코드 블록으로 작성한다.
6. 전체 가이드라인은 101개 항목 이내로, 항목당 2문장 이내로 작성한다.
