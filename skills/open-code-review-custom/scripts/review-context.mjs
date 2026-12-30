/**
 * 저장소의 브랜치별 기록에서 사용자가 확정한 리뷰 기본값만 조회한다.
 * --draft는 추가할 Markdown을 출력한다. 파일과 Git 상태를 변경하지 않는다.
 */
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { proseLines, validateWorklogContent, worklogLocation, worklogFilename } from "../../../scripts/worklog.mjs";
import { unprotectedDataPaths } from "../../../scripts/lib/project-data.mjs";

const title = "코드 리뷰 기준 결정";
const reportLabel = "- 보고 기준 — ";
const relatedLabel = "- 외부 연관 소스 — ";
const confirmation = "- 사용자 확인 시각 — ";

function checkFields(fields) {
  if (!fields || !Object.keys(fields).length || Object.keys(fields).some((key) => !["report", "relatedSources"].includes(key))) {
    throw new Error("사용자가 확정한 report 또는 relatedSources가 필요합니다");
  }
  if (Object.hasOwn(fields, "report") && !["일반", "사용자 피해가 큰 문제만"].includes(fields.report)) {
    throw new Error("보고 기준을 확인하세요");
  }
  if (Object.hasOwn(fields, "relatedSources")) {
    const names = fields.relatedSources;
    if (!Array.isArray(names) || names.some((name) => typeof name !== "string" || name === "없음"
        || !/^[\p{L}\p{N}_][\p{L}\p{N}._-]*$/u.test(name)) || new Set(names).size !== names.length) {
      throw new Error("외부 연관 소스에는 중복 없는 저장소 이름 배열을 지정하세요");
    }
  }
}

function draft(fields) {
  checkFields(fields);
  const now = new Date();
  const date = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const lines = [
    "## " + date + " " + title, "",
    "사용자가 이 저장소의 모든 브랜치에 적용할 리뷰 기본값을 확정했다.", "", "### 변경 사항", "",
  ];
  if (fields.report) lines.push(reportLabel + fields.report);
  if (fields.relatedSources) lines.push(relatedLabel + (fields.relatedSources.join(", ") || "없음"));
  lines.push("", "### 검증 결과", "", confirmation + now.toISOString());
  const entry = lines.join("\n");
  validateWorklogContent("# Worklog: main\n\n" + entry, "main");
  return entry;
}

function* decisions(content, file) {
  if (!content.includes(title)) return;
  const body = proseLines(content, { includeQuotes: false }).join("\n");
  const branch = body.match(/^\n*# Worklog: (.+)\n/u)?.[1];
  if (!branch || worklogFilename(branch) !== file) return;
  for (const section of body.split(/^## /mu).slice(1)) {
    const [heading, ...lines] = section.split("\n");
    if (heading.slice(11) !== title || !/^\d{4}-\d\d-\d\d /u.test(heading)) continue;
    const changes = lines.indexOf("### 변경 사항");
    const verification = lines.indexOf("### 검증 결과");
    if (changes < 0 || verification <= changes) continue;
    const proof = lines.slice(verification + 1).find((line) => line.startsWith(confirmation));
    if (!proof) continue;
    const time = proof.slice(confirmation.length);
    if (!Number.isFinite(Date.parse(time)) || new Date(time).toISOString() !== time) {
      throw new Error("리뷰 기본값의 사용자 확인 시각을 확인하세요");
    }
    const fields = {};
    for (const line of lines.slice(changes + 1, verification).filter(Boolean)) {
      if (line.startsWith(reportLabel) && !Object.hasOwn(fields, "report")) {
        fields.report = line.slice(reportLabel.length);
      } else if (line.startsWith(relatedLabel) && !Object.hasOwn(fields, "relatedSources")) {
        const value = line.slice(relatedLabel.length);
        fields.relatedSources = value === "없음" ? [] : value.split(", ");
      } else throw new Error("리뷰 기본값의 변경 사항을 확인하세요");
    }
    checkFields(fields);
    yield { fields, time, file };
  }
}

function lookup(repository, workspace) {
  const { directory, workspace: root } = worklogLocation(repository, workspace);
  const result = { report: null, relatedSources: null, records: {} };
  if (!lstatSync(directory, { throwIfNoEntry: false })) return result;
  if (unprotectedDataPaths(root, [directory]).length) throw new Error("작업 기록과 지표의 Git 제외 여부를 확인하세요");
  for (const file of readdirSync(directory)) {
    if (!file.endsWith(".md")) continue;
    const path = join(directory, file);
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.nlink !== 1) throw new Error("브랜치 기록은 단일 일반 파일이어야 합니다");
    for (const { fields, time } of decisions(readFileSync(path, "utf8"), file)) {
      for (const [key, value] of Object.entries(fields)) {
        const previous = result.records[key];
        if (!previous || previous.time < time) {
          result[key] = value;
          result.records[key] = { time, file };
        } else if (previous.time === time && JSON.stringify(result[key]) !== JSON.stringify(value)) {
          result[key] = null;
          result.records[key] = { time, conflict: true };
        }
      }
    }
  }
  return result;
}

try {
  const args = process.argv.slice(2);
  if (args.length === 2 && args[0] === "--draft") console.log(draft(JSON.parse(args[1])));
  else if (args.length === 3 && args[1] === "--workspace" && args[2]) console.log(JSON.stringify(lookup(args[0], args[2])));
  else throw new Error("REPOSITORY --workspace WORKSPACE 또는 --draft JSON을 지정하세요");
} catch (error) {
  console.error(error instanceof SyntaxError ? "기본값 JSON을 확인하세요" : error.message);
  process.exitCode = 2;
}
