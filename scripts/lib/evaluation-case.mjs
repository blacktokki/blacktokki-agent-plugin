/** 평가 문서의 공개 입력과 비공개 검토 기준을 분리한다. */
import { parseDocument } from "yaml";

const fields = new Set(["version", "mode", "scope", "contrastOf", "guardedFailureClass", "feedback", "resultVocabulary", "expected"]);
const sections = new Set(["작업 요청", "맥락", "근거", "기대 결과", "유지할 경로"]);

function bullets(text, heading) {
  return (text ?? "").split("\n").map((line) => {
    if (!/^- \S/u.test(line)) throw new Error(heading + "에 한 줄에 하나씩 '- ' 목록이 필요합니다.");
    return line.slice(2).replaceAll("\\[", "[");
  });
}

// 가상 문서의 제목과 링크는 실제 사례의 섹션이나 링크로 해석하지 않는다.
function readBody(body) {
  const lines = body.trim().split("\n");
  const title = /^# (.+)$/u.exec(lines.shift())?.[1].trim();
  if (!title) throw new Error("사례 제목이 필요합니다.");
  const text = new Map(), sources = new Map(), results = new Map();
  while (lines.length) {
    const line = lines.shift();
    if (!line.trim()) continue;
    const document = /^## (원문|기대 본문)(?: `([^`]+)`)?$/u.exec(line);
    if (document) {
      const group = document[1] === "원문" ? sources : results;
      const path = document[2];
      if (group.has(path)) throw new Error(line + "이 중복됐습니다.");
      while (lines[0]?.trim() === "") lines.shift();
      const start = lines.shift();
      const end = lines.indexOf("````");
      if (start !== "````markdown" || end < 1) throw new Error(line + "의 Markdown 코드 블록을 확인하세요.");
      group.set(path, lines.splice(0, end).join("\n"));
      lines.shift();
      continue;
    }
    const heading = /^## (.+)$/u.exec(line)?.[1];
    if (!sections.has(heading) || text.has(heading)) throw new Error("알 수 없거나 중복된 섹션입니다. " + line);
    const content = [];
    while (lines.length && !/^#{1,2} /u.test(lines[0])) content.push(lines.shift());
    const value = content.join("\n").trim();
    if (!value) throw new Error(heading + " 내용이 비어 있습니다.");
    text.set(heading, value);
  }
  return { title, text, sources, results };
}

function documents(entries) {
  return [...entries].map(([path, text]) => ({ path, text }));
}

/**
 * YAML frontmatter와 Markdown 본문을 검증하고 평가용 필드로 변환한다.
 * @param {string} source 사례 파일 전문
 * @returns {object} 대상과 ID를 제외한 평가 사례
 * @throws {Error} 메타데이터, 섹션 또는 예시 문서의 형식이 잘못됐을 때
 */
export function parseEvaluationMarkdown(source) {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/u.exec(source.replaceAll("\r\n", "\n"));
  if (!match) throw new Error("YAML frontmatter가 필요합니다.");
  const yaml = parseDocument(match[1], { prettyErrors: false });
  const issue = yaml.errors[0] ?? yaml.warnings[0];
  if (issue) throw new Error("YAML 오류 " + issue.message);
  const meta = yaml.toJS({ maxAliasCount: 0 });
  if (meta?.version !== 1) throw new Error("지원하지 않는 사례 버전입니다.");
  for (const key of Object.keys(meta)) {
    if (!fields.has(key)) throw new Error("허용되지 않은 frontmatter 필드입니다. " + key);
  }
  if (!["scored", "manual"].includes(meta.mode)) throw new Error("mode는 scored 또는 manual이어야 합니다.");
  const { title, text, sources, results } = readBody(match[2]);
  const task = { title, instruction: text.get("작업 요청") };
  const context = text.get("맥락");
  if (context) task.context = context.startsWith("- ") ? bullets(context, "맥락") : context;
  const [primary, ...others] = documents(sources);
  if (primary) {
    if (primary.path) task.sourcePath = primary.path;
    task.source = primary.text;
    if (others.length) task.otherSources = others;
  }
  task.evidence = bullets(text.get("근거"), "근거");
  const { resultVocabulary, ...entry } = meta;
  if (resultVocabulary !== undefined) task.resultVocabulary = resultVocabulary;

  if (entry.mode === "scored") {
    if (results.size || text.has("기대 결과") || text.has("유지할 경로")) {
      throw new Error("scored 사례의 기대 조건은 YAML expected에 작성하세요.");
    }
  } else {
    if (Object.hasOwn(entry, "expected")) throw new Error("manual 사례의 기대 결과는 본문에 작성하세요.");
    const expected = { constraints: bullets(text.get("기대 결과"), "기대 결과") };
    if (results.size || text.has("유지할 경로")) {
      const unchanged = text.has("유지할 경로") ? bullets(text.get("유지할 경로"), "유지할 경로") : [];
      const paths = [...results.keys(), ...unchanged];
      if (!primary || !results.has(primary.path) || paths.length !== sources.size
          || new Set(paths).size !== paths.length || paths.some((path) => !sources.has(path))) {
        throw new Error("기대 본문과 유지할 경로가 원문과 일치하지 않습니다.");
      }
      expected.text = results.get(primary.path);
      results.delete(primary.path);
      if (results.size) expected.otherTexts = documents(results);
      if (unchanged.length) expected.unchangedPaths = unchanged;
    }
    entry.expected = expected;
  }
  return { ...entry, task };
}
