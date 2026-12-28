/**
 * worklog의 명령·Git·세션 근거와 읽기 전용 SQLite 처리를 제공합니다.
 * 기록의 명령·코드는 실행하지 않고 Git·SQLite 조회 프로세스와 일반 JSONL에서 근거를 읽습니다.
 * 원문을 별도 저장하지 않으며 오류와 자원 경계를 보존합니다.
 * @module worklog-lib
 */
import { execFileSync, spawn } from "node:child_process";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { createReadStream, lstatSync, readdirSync, readlinkSync, statSync } from "node:fs";
import { devNull } from "node:os";
import { basename, dirname, extname, isAbsolute, join, parse, resolve, sep } from "node:path";
import { PassThrough } from "node:stream";
import { pipeline } from "node:stream/promises";
import { gitEnvironment } from "./repositories.mjs";

/**
 * 저장소 이름이 지표 디렉터리나 다른 저장소의 하네스 기록과 겹치지 않게 합니다.
 * @param {string} name Git 원본 폴더명
 * @param {boolean} [harness] 하네스 기록 여부
 * @returns {string} 중앙 worklog의 하위 폴더명
 */
export function worklogCategory(name, harness = false) {
  const category = name.replaceAll("%", "%25").replace(/^_(?=metric$)/iu, "%5F").replace(/-(?=harness$)/iu, "%2D");
  return harness ? category + "-harness" : category;
}

/**
 * 기록 경로를 Git 원본 폴더명으로 되돌리고 경로 이탈이나 이름의 중복 해석을 막습니다.
 * @param {string} category 중앙 worklog의 하위 폴더명
 * @returns {string} 원본 폴더명
 * @throws {Error} 원본 폴더명으로 복원할 수 없는 경로
 */
export function worklogRepository(category) {
  const base = category.replace(/-harness$/u, "");
  const name = decodeURIComponent(base);
  if (!name || name === "." || name === ".." || basename(name) !== name || worklogCategory(name) !== base) {
    throw new Error("작업 기록의 원본 저장소 이름을 확인할 수 없습니다");
  }
  return name;
}

/**
 * Git branch 이름의 슬래시만 __로 치환하며 나머지 문자는 파일명에 보존합니다.
 * @param {string} branch Git branch 이름
 * @returns {string} URL 인코딩하지 않은 worklog 파일명
 * @throws {Error} 브랜치가 비었거나 앞뒤 공백·줄바꿈이 있을 때
 */
export function worklogFilename(branch) {
  if (typeof branch !== "string" || !branch.trim() || branch !== branch.trim()) throw new Error("작업 브랜치가 필요합니다");
  if (/[\r\n]/u.test(branch)) throw new Error("브랜치 이름에 줄바꿈을 사용할 수 없습니다");
  return `${branch.replaceAll("/", "__")}.md`;
}

/**
 * 리터럴 명령과 도구 출력 연결: 이 구역은 기록된 코드를 평가하거나 명령을 실행하지 않습니다.
 * 문자열·주석·템플릿·정규식 내부는 실행 코드로 추정하지 않습니다.
 */

const templateQuote = String.fromCharCode(96);
const identifier = /^[A-Za-z_$][A-Za-z0-9_$]*$/u;
// Retain the reference parser's Unicode digit guard for template octal escapes.
const digit = /[\p{Nd}\u00b2-\u00b3\u00b9\u1369-\u1371\u19da\u2070\u2074-\u2079\u2080-\u2089\u2460-\u2468\u2474-\u247c\u2488-\u2490\u24ea\u24f5-\u24fd\u24ff\u2776-\u277e\u2780-\u2788\u278a-\u2792\u{10a40}-\u{10a43}\u{10e60}-\u{10e68}\u{11052}-\u{1105a}\u{1f100}-\u{1f10a}]/u;
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function decodeString(raw) {
  const quote = raw[0], body = raw.slice(1, -1);
  if (quote === '"') {
    try { return JSON.parse(raw); } catch { return null; }
  }
  if (quote === "'") {
    if (/\\(?![\\'"bfnrtv0]|x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4})/u.test(body)
        || /\\0[0-9]/u.test(body) || /[\r\n]/u.test(body)) return null;
  } else if (quote !== templateQuote || body.includes("$" + "{")) return null;
  const escapes = {
    "\\": "\\", [templateQuote]: templateQuote, "'": "'", '"': '"',
    b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v", 0: "\0",
  };
  let result = "", index = 0;
  while (index < body.length) {
    const char = body[index++];
    if (char !== "\\") { result += char; continue; }
    if (index >= body.length) return null;
    const escaped = body[index++];
    if (escaped === "0" && index < body.length
        && (quote === templateQuote ? digit.test(String.fromCodePoint(body.codePointAt(index))) : /[0-9]/u.test(body[index]))) return null;
    if (own(escapes, escaped)) result += escapes[escaped];
    else if (escaped === "x" || escaped === "u") {
      const length = escaped === "x" ? 2 : 4, digits = body.slice(index, index + length);
      if (digits.length !== length || /[^0-9a-fA-F]/u.test(digits)) return null;
      result += String.fromCharCode(Number.parseInt(digits, 16));
      index += length;
    } else return null;
  }
  return result;
}

function tokens(source) {
  if (typeof source !== "string") return [];
  const result = [], length = source.length, offsets = new Uint32Array(length + 1);
  let point = 0;
  for (let offset = 0; offset < length;) {
    const width = String.fromCodePoint(source.codePointAt(offset)).length;
    for (let part = 0; part < width; part++) offsets[offset + part] = point;
    offset += width;
    offsets[offset] = ++point;
  }
  const expressionStarts = new Set(["(", "[", "{", ":", ",", ";", "=", "!", "?", "=>",
    "return", "yield", "throw", "case", "&&", "||", "??"]);
  const append = (kind, value, start, end) => result.push({ kind, value, start, end, position: offsets[start] });
  let index = 0;
  while (index < length) {
    const char = String.fromCodePoint(source.codePointAt(index));
    if (/[\p{White_Space}\u001c-\u001f]/u.test(char)) { index += char.length; continue; }
    if (source.startsWith("//", index)) {
      const end = source.indexOf("\n", index + 2);
      index = end < 0 ? length : end + 1;
      continue;
    }
    if (source.startsWith("/*", index)) {
      const end = source.indexOf("*/", index + 2);
      if (end < 0) return [];
      index = end + 2;
      continue;
    }
    const start = index;
    if (char === '"' || char === "'" || char === templateQuote) {
      const quote = char;
      index++;
      let closed = false;
      while (index < length) {
        if (source[index] === "\\") index += 2;
        else if (source[index] === quote) { index++; closed = true; break; }
        else index++;
      }
      if (!closed) return [];
      const raw = source.slice(start, index);
      if (quote === templateQuote && raw.includes("$" + "{")) return [];
      const value = decodeString(raw);
      append(value !== null ? "string" : "opaque", value, start, index);
      continue;
    }
    if (char === "/" && (!result.length || expressionStarts.has(result.at(-1).value))) {
      index++;
      let inClass = false, closed = false;
      while (index < length && !"\r\n".includes(source[index])) {
        if (source[index] === "\\") { index += 2; continue; }
        if (source[index] === "[") inClass = true;
        else if (source[index] === "]") inClass = false;
        else if (source[index] === "/" && !inClass) {
          index++;
          while (index < length && /^\p{L}$/u.test(String.fromCodePoint(source.codePointAt(index)))) {
            index += String.fromCodePoint(source.codePointAt(index)).length;
          }
          closed = true;
          break;
        }
        index++;
      }
      if (!closed) return [];
      append("opaque", null, start, index);
      continue;
    }
    const name = /^[A-Za-z_$][A-Za-z0-9_$]*/u.exec(source.slice(index));
    if (name) {
      index += name[0].length;
      append("identifier", name[0], start, index);
      continue;
    }
    const punctuation = ["...", "=>", "?.", "&&", "||", "??"].find(value => source.startsWith(value, index)) ?? char;
    index += punctuation.length;
    append("punctuation", punctuation, start, index);
  }
  return result;
}

function parseObject(stream, start) {
  if (start >= stream.length || stream[start].value !== "{") return null;
  const pairs = [], stack = [], closing = { ")": "(", "]": "[", "}": "{" };
  let segment = [];
  for (let index = start + 1; index < stream.length; index++) {
    const token = stream[index], value = token.value;
    if (!stack.length && token.kind === "punctuation" && [",", "}"].includes(value)) {
      if (segment.length) {
        if (segment.length < 3 || !["identifier", "string"].includes(segment[0].kind)
            || segment[1].value !== ":") return null;
        pairs.push([segment[0].value, segment.slice(2)]);
      } else if (value === "," && index !== start + 1) return null;
      segment = [];
      if (value === "}") return [pairs, index];
      continue;
    }
    if (token.kind === "punctuation" && ["(", "[", "{"].includes(value)) stack.push(value);
    else if (token.kind === "punctuation" && own(closing, value)) {
      if (!stack.length || stack.pop() !== closing[value]) return null;
    }
    segment.push(token);
  }
  return null;
}

function scan(source) {
  const stream = tokens(source), commands = [];
  let recognized = 0;
  for (let index = 0; index < stream.length - 3; index++) {
    if (!(stream[index].kind === "identifier" && stream[index].value === "tools"
        && stream[index + 1].value === "." && stream[index + 2].kind === "identifier"
        && stream[index + 2].value === "exec_command" && stream[index + 3].value === "(")) continue;
    if (index && [".", "?."].includes(stream[index - 1].value)) continue;
    recognized++;
    const parsed = parseObject(stream, index + 4);
    if (!parsed) continue;
    const [properties, end] = parsed;
    if (end + 1 >= stream.length || stream[end + 1].value !== ")") continue;
    const values = new Map();
    let valid = true;
    for (const [key, valueTokens] of properties) {
      if (values.has(key)) { valid = false; break; }
      values.set(key, valueTokens);
    }
    if (!valid || !values.has("cmd")) continue;
    const command = { position: stream[index].position };
    for (const key of ["cmd", "workdir"]) {
      if (!values.has(key)) continue;
      const valueTokens = values.get(key);
      if (valueTokens.length !== 1 || valueTokens[0].kind !== "string") { valid = false; break; }
      command[key] = valueTokens[0].value;
    }
    if (valid) commands.push(command);
  }
  return [commands, recognized];
}

/**
 * Return source-order literal command dictionaries without executing source.
 * Unsupported calls are ignored; position is a Unicode code-point offset.
 * @param {unknown} source JavaScript source to inspect.
 * @returns {Array<{position:number,cmd:string,workdir?:string}>} Literal commands.
 */
export function extract_literal_commands(source) {
  return scan(source)[0];
}

function sequence(stream, index, values) {
  return values.every((value, offset) => index + offset < stream.length
    && stream[index + offset].value === value
    && stream[index + offset].kind === (identifier.test(value) ? "identifier" : "punctuation"));
}

function sequentialEmission(source, commands) {
  const stream = tokens(source), positions = [];
  let index = 0;
  while (index < stream.length) {
    if (stream[index].value === ";" && stream[index].kind === "punctuation") { index++; continue; }
    let variable = null, wrapped = false;
    if (index + 3 < stream.length && sequence(stream, index, ["const"])
        && stream[index + 1].kind === "identifier" && sequence(stream, index + 2, ["=", "await"])) {
      variable = stream[index + 1].value;
      index += 4;
    } else if (sequence(stream, index, ["text", "(", "await"])) {
      wrapped = true;
      index += 3;
    } else if (commands.length === 1 && sequence(stream, index, ["await"])) index++;
    else if (commands.length !== 1) return false;
    if (!sequence(stream, index, ["tools", ".", "exec_command", "("])) return false;
    const parsed = parseObject(stream, index + 4);
    if (!parsed || !sequence(stream, parsed[1] + 1, [")"])) return false;
    positions.push(stream[index].position);
    index = parsed[1] + 2;
    if (wrapped) {
      if (!sequence(stream, index, [")"])) return false;
      index++;
    } else if (variable !== null) {
      if (sequence(stream, index, [";"])) index++;
      const pattern = [
        ["text", "(", variable, ")"],
        ["text", "(", variable, ".", "output", ")"],
        ["text", "(", "JSON", ".", "stringify", "(", variable, ")", ")"],
      ].find(value => sequence(stream, index, value));
      if (!pattern) return false;
      index += pattern.length;
    }
  }
  return positions.length === commands.length && positions.every((position, index) => position === commands[index].position);
}

function orderedOutputs(output, count) {
  if (typeof output === "string") {
    try { output = JSON.parse(output); } catch { return null; }
  }
  if (object(output) && Array.isArray(output.content)) output = output.content;
  if (object(output) && count === 1) output = [output];
  if (Array.isArray(output) && output.length === count + 1) {
    const header = output[0];
    if (object(header) && header.type === "text" && typeof header.text === "string"
        && /^Script completed\r?\nWall time [0-9]+(?:\.[0-9]+)? seconds\r?\nOutput:\r?\n?$/u.exec(header.text)?.[0] === header.text) {
      output = output.slice(1);
    }
  }
  if (!Array.isArray(output) || output.length !== count) return null;
  const values = [];
  for (let block of output) {
    if (object(block) && block.type === "text" && typeof block.text === "string") {
      try { block = JSON.parse(block.text); } catch { return null; }
    }
    if (!object(block) || !["output", "result", "value", "error", "reason"].some(key => own(block, key))) return null;
    values.push(block);
  }
  return values;
}

function batchOrder(source, commands) {
  const key = batchIndexKey(source, commands);
  if (key !== null) return ["indexed", key];
  const stream = tokens(source), matches = [];
  for (const [start, token] of stream.entries()) {
    if (token.kind !== "identifier") continue;
    if (token.value === "for" && start + 16 < stream.length && sequence(stream, start, ["for", "(", "let"])
        && stream[start + 3].kind === "identifier" && stream[start + 9].kind === "identifier") {
      const indexName = stream[start + 3].value, resultName = stream[start + 9].value;
      const pattern = ["for", "(", "let", indexName, "=", "0", ";", indexName, "<",
        resultName, ".", "length", ";", indexName, "+", "+", ")",
        "text", "(", "{", indexName, ",", "...", resultName, "[", indexName, "]", "}", ")"];
      if (sequence(stream, start, pattern)) {
        const end = start + pattern.length;
        const replacement = resultName + ".forEach((result," + indexName + ")=>text({" + indexName + ",...result}))";
        const normalized = source.slice(0, token.start) + replacement + source.slice(stream[end - 1].end);
        const normalizedKey = batchIndexKey(normalized, commands);
        if (normalizedKey !== null) matches.push(["indexed", normalizedKey]);
      }
    }
    if (sequence(stream, start, [token.value, ".", "forEach", "(", "text", ")"])) {
      const end = start + 6, replacement = token.value + ".forEach((result,i)=>text({i,...result}))";
      const normalized = source.slice(0, token.start) + replacement + source.slice(stream[end - 1].end);
      if (batchIndexKey(normalized, commands) !== null) matches.push(["ordered", null]);
    }
  }
  return matches.length === 1 ? matches[0] : null;
}

function batchIndexKey(source, commands) {
  const stream = tokens(source);
  const at = (index, value = null, kind = null) => index < stream.length
    && (value === null || stream[index].value === value) && (kind === null || stream[index].kind === kind);
  const seq = (index, values) => sequence(stream, index, values);
  const depth = [], topLevel = new Set(), closing = { ")": "(", "]": "[", "}": "{" };
  for (const [index, token] of stream.entries()) {
    if (!depth.length) topLevel.add(index);
    if (token.kind !== "punctuation") continue;
    if (["(", "[", "{"].includes(token.value)) depth.push(token.value);
    else if (own(closing, token.value) && (!depth.length || depth.pop() !== closing[token.value])) return null;
  }
  if (depth.length) return null;
  const candidates = [];
  for (const start of topLevel) {
    if (stream.slice(0, start).some(token => token.kind !== "punctuation" || token.value !== ";")) continue;
    if (!(at(start, "const", "identifier") && at(start + 1, null, "identifier")
        && seq(start + 2, ["=", "await", "Promise", "."]) && at(start + 6, null, "identifier")
        && ["all", "allSettled"].includes(stream[start + 6].value) && seq(start + 7, ["(", "["]))) continue;
    const resultName = stream[start + 1].value, batchKind = stream[start + 6].value, positions = [];
    let index = start + 9;
    while (seq(index, ["tools", ".", "exec_command", "("])) {
      const parsed = parseObject(stream, index + 4);
      if (!parsed) break;
      const end = parsed[1];
      if (!at(end + 1, ")", "punctuation")) break;
      positions.push(stream[index].position);
      index = end + 2;
      if (at(index, ",", "punctuation")) index++;
      else break;
    }
    if (positions.length !== commands.length || positions.some((value, offset) => value !== commands[offset].position)
        || !seq(index, ["]", ")"])) continue;
    index += 2;
    if (at(index, ";", "punctuation")) index++;
    if (!seq(index, [resultName, ".", "forEach", "(", "("])) continue;
    index += 5;
    if (!(at(index, null, "identifier") && at(index + 1, ",", "punctuation")
        && at(index + 2, null, "identifier") && seq(index + 3, [")", "=>"]))) continue;
    const itemName = stream[index].value, indexName = stream[index + 2].value;
    if (itemName === indexName || [itemName, indexName].some(name => ["text", "tools", "Promise"].includes(name))) continue;
    index += 5;
    const block = at(index, "{", "punctuation");
    if (block) {
      index++;
      if (at(index, "return", "identifier")) index++;
    }
    if (!seq(index, ["text", "(", "{"])) continue;
    index += 3;
    if (!at(index, null, "identifier") || !["i", "index"].includes(stream[index].value)) continue;
    const indexKey = stream[index++].value;
    if (at(index, ":", "punctuation")) {
      index++;
      if (!at(index, indexName, "identifier")) continue;
      index++;
    } else if (indexKey !== indexName) continue;
    if (!seq(index, [","])) continue;
    index++;
    if (seq(index, ["result", ":", itemName])) index += 3;
    else if (!seq(index, ["..."])) continue;
    else if (at(index + 1, itemName, "identifier")) index += 2;
    else if (batchKind === "allSettled" && seq(index + 1, ["(", itemName, ".", "status", "=", "=", "="])
        && at(index + 8, "fulfilled", "string") && seq(index + 9, ["?", itemName, ".", "value", ":", "{",
          "error", ":", "String", "(", itemName, ".", "reason", ")", "}", ")"])) index += 25;
    else continue;
    if (!seq(index, ["}", ")"])) continue;
    index += 2;
    if (block) {
      if (at(index, ";", "punctuation")) index++;
      if (!at(index, "}", "punctuation")) continue;
      index++;
    }
    if (!at(index, ")", "punctuation")) continue;
    if (stream.slice(index + 1).some(token => token.kind !== "punctuation" || token.value !== ";")) continue;
    candidates.push(indexKey);
  }
  return candidates.length === 1 ? candidates[0] : null;
}

/**
 * Pair only fully understood calls and statically proven output ordering.
 * Direct single calls preserve their result; multiple results require exact
 * sequential emission or a literal batch with unchanged, complete indices.
 * Rejected results complete the index set but produce no command/result pair.
 * @param {unknown} source JavaScript source to inspect without evaluating it.
 * @param {unknown} output Runner result object or exact top-level result blocks.
 * @returns {Array<[{position:number,cmd:string,workdir?:string},unknown]>} Ordered pairs.
 */
export function pair_literal_commands(source, output) {
  const [commands, recognized] = scan(source);
  if (!commands.length || recognized !== commands.length) return [];
  const sequential = sequentialEmission(source, commands);
  if (commands.length === 1 && sequential) return [[commands[0], output]];
  const order = batchOrder(source, commands);
  if (sequential || order !== null && order[0] === "ordered") {
    const values = orderedOutputs(output, commands.length);
    if (values === null) return [];
    return commands.flatMap((command, index) => values[index].status !== "rejected" ? [[command, values[index]]] : []);
  }
  if (order === null) return [];
  const indexKey = order[1], values = orderedOutputs(output, commands.length);
  if (values === null) return [];
  const indexed = new Map();
  for (const value of values) {
    if (!object(value) || !(["output", "result", "value", "error"].some(key => own(value, key))
        || value.status === "rejected" && own(value, "reason"))) continue;
    if (!own(value, indexKey)) continue;
    const indices = ["i", "index"].filter(key => own(value, key)).map(key => value[key]);
    if (indices.some(item => !Number.isInteger(item)) || new Set(indices).size !== 1 || indexed.has(indices[0])) return [];
    indexed.set(indices[0], value);
  }
  if (indexed.size !== commands.length || commands.some((_, index) => !indexed.has(index))) return [];
  return commands.flatMap((command, index) => {
    const value = indexed.get(index);
    return value.status !== "rejected" && !(object(value.result) && value.result.status === "rejected")
      ? [[command, value]] : [];
  });
}

/** Git 근거: 읽기 전용 Git 조회와 로컬 기록으로 저장소·작업 트리·브랜치를 확인합니다. */

/** 충돌하는 브랜치 관측을 표시하며 유효한 작업 브랜치로 취급하지 않습니다. */
export const UNRESOLVED_BRANCH = "__unresolved_branch__";
const branch_cache = new Map(), identity_cache = new Map(), related_cache = new Map();
const BACKTICK = String.fromCharCode(96);
const previousWorkspace = new AsyncLocalStorage();

/** 집계 한 번에 한해 Git 양방향 근거가 확인된 이전 작업공간의 원본 경로만 연결한다. */
export function withPreviousWorkspace(mapping, collect) {
  return mapping ? previousWorkspace.run(mapping, collect) : collect();
}

function canonical_path(value) {
  const moved = previousWorkspace.getStore();
  if (moved && value.startsWith(moved.from) && !value.split(sep).includes("..")) {
    const suffix = value.slice(moved.from.length);
    if (!suffix || moved.roots.some((root) => suffix === root || suffix.startsWith(root + sep))) value = moved.to + suffix;
  }
  const absolute = isAbsolute(value) ? value : process.cwd() + sep + value;
  const root = parse(absolute).root;
  const seen = new Set();
  function components(current, parts) {
    for (const part of parts) {
      if (!part || part === ".") continue;
      if (part === "..") { current = dirname(current); continue; }
      const path = join(current, part); let metadata;
      try { metadata = lstatSync(path); } catch { current = path; continue; }
      if (!metadata.isSymbolicLink()) { current = path; continue; }
      if (seen.has(path)) throw new Error("순환하는 심볼릭 링크 경로입니다");
      seen.add(path);
      const target = readlinkSync(path), targetRoot = isAbsolute(target) ? parse(target).root : "";
      current = components(targetRoot || current, target.slice(targetRoot.length).split(sep));
      seen.delete(path);
    }
    return current;
  }
  return components(root, absolute.slice(root.length).split(sep));
}

function ancestor(path, root) {
  for (let parent = dirname(root); parent !== root; root = parent, parent = dirname(root)) {
    if (path === parent) return true;
  }
  return false;
}

function git(args) {
  return execFileSync("git", args, {
    env: gitEnvironment(), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000,
  });
}

function parse_json(value) { try { return JSON.parse(value); } catch { return null; } }
function joined_command(command) { return Array.isArray(command) ? command.map(String).join(" ") : command; }
function dynamic(token) { return token.includes("$") || token.includes(BACKTICK); }
function quote_shell(value) { return /^[\w@%+=:,./-]+$/u.test(value) ? value : "'" + value.replaceAll("'", "'\"'\"'") + "'"; }
function json_command(command) {
  if (typeof command === "string") {
    const args = parse_json(command);
    if (object(args)) return args.cmd;
  }
  return command;
}

/**
 * 리터럴 셸 문자열을 평가 없이 토큰으로 나눕니다.
 * @param {string} value 셸 문자열
 * @param {{punctuation?:string,whitespace?:string,comments?:boolean}} [options] shlex와 같은 구분자 설정
 * @returns {string[]} 따옴표·escape를 해제한 토큰
 * @throws {SyntaxError} 닫히지 않은 따옴표 또는 escape
 */
export function shell_tokens(value, { punctuation = "", whitespace = " \t\r\n", comments = false } = {}) {
  if (typeof value !== "string") throw new TypeError("셸 입력은 문자열이어야 합니다");
  const tokens = []; let word = "", started = false, quote = null;
  const flush = () => { if (started) tokens.push(word); word = ""; started = false; };
  for (let i = 0; i < value.length; i += 1) {
    const char = value[i];
    if (quote === "'") {
      if (char === quote) quote = null; else word += char;
      continue;
    }
    if (quote === '"') {
      if (char === quote) { quote = null; continue; }
      if (char === "\\") {
        if (++i >= value.length) throw new SyntaxError("끝나지 않은 셸 escape입니다");
        if (!["\\", '"'].includes(value[i])) word += "\\";
        word += value[i];
      } else word += char;
      continue;
    }
    if (char === "'" || char === '"') { started = true; quote = char; continue; }
    if (char === "\\") {
      if (++i >= value.length) throw new SyntaxError("끝나지 않은 셸 escape입니다");
      started = true; word += value[i]; continue;
    }
    if (comments && char === "#") {
      flush();
      while (i < value.length && value[i] !== "\n") i += 1;
      continue;
    }
    if (whitespace.includes(char)) { flush(); continue; }
    if (punctuation.includes(char)) {
      flush(); let token = char;
      while (i + 1 < value.length && punctuation.includes(value[i + 1])) token += value[++i];
      tokens.push(token); continue;
    }
    started = true; word += char;
  }
  if (quote !== null) throw new SyntaxError("닫히지 않은 셸 따옴표입니다");
  flush(); return tokens;
}

/**
 * detached HEAD와 reflog 확장을 제외한 실제 Git 브랜치 이름을 검증합니다.
 * @param {unknown} value 후보 이름
 * @returns {boolean} 리터럴 Git 브랜치 이름 여부
 */
export function valid_branch(value) {
  if (typeof value !== "string" || !value || ["HEAD", UNRESOLVED_BRANCH].includes(value)) return false;
  if (branch_cache.has(value)) return branch_cache.get(value);
  let valid = false;
  try { valid = git(["check-ref-format", "--branch", value]).replace(/\n+$/u, "") === value; } catch { /* 유효하지 않은 이름 */ }
  branch_cache.set(value, valid); return valid;
}

/**
 * 경로의 실제 작업 트리와 공유 Git 디렉터리를 조회합니다.
 * @param {string} value 파일 또는 디렉터리 경로
 * @returns {[string,string]|null} 작업 트리·공유 Git 디렉터리
 */
export function git_identity(value) {
  if (identity_cache.has(value)) return identity_cache.get(value);
  let path = canonical_path(value), result = null;
  while (true) {
    try { if (statSync(path).isDirectory()) break; } catch { /* 존재하는 상위 경로 탐색 */ }
    if (dirname(path) === path) break;
    path = dirname(path);
  }
  try {
    result = [canonical_path(git(["-C", path, "rev-parse", "--show-toplevel"]).trim()),
      canonical_path(git(["-C", path, "rev-parse", "--path-format=absolute", "--git-common-dir"]).trim())];
  } catch { /* Git 저장소 밖의 경로 */ }
  identity_cache.set(value, result); return result;
}

/**
 * 작업공간 상위 경로 또는 같은 Git을 공유하는 작업 트리인지 확인합니다.
 * @param {unknown} cwd 세션 경로
 * @param {string} repository 대상 저장소
 * @returns {boolean} 관련 경로 여부
 */
export function related(cwd, repository) {
  if (typeof cwd !== "string") return false;
  const path = canonical_path(cwd), root = canonical_path(repository);
  const key = JSON.stringify([path, root]);
  if (related_cache.has(key)) return related_cache.get(key);
  const identity = git_identity(path), expected = git_identity(root);
  const result = ancestor(path, root) || Boolean(identity && expected && identity[1] === expected[1]);
  related_cache.set(key, result); return result;
}

/**
 * 상위 작업공간을 제외하고 대상 저장소의 실제 경로인지 확인합니다.
 * @param {unknown} cwd 활동 경로
 * @param {string} repository 대상 저장소
 * @returns {boolean} 대상 저장소 내부 여부
 */
export function in_repository(cwd, repository) {
  if (typeof cwd !== "string") return false;
  const path = canonical_path(cwd), root = canonical_path(repository);
  return !ancestor(path, root) && related(path, root);
}

/**
 * 단일 하네스 CLI의 리터럴 저장소 인수를 읽습니다.
 * @param {unknown} command 명령 또는 JSON exec 인수
 * @returns {string|false|null} 대상, 거부 또는 CLI 아님
 */
export function literal_cli_repository(command) {
  if (Array.isArray(command)) command = command.map((part) => quote_shell(String(part))).join(" ");
  command = json_command(command);
  if (typeof command !== "string") return null;
  let tokens;
  try { tokens = shell_tokens(command, { punctuation: ";&|<>", comments: true }); }
  catch { return /^\s*node\s+.*(?:worklog|snapshot-repository)\.mjs/u.test(command) ? false : null; }
  if (tokens.length < 2 || basename(tokens[0]) !== "node") return null;
  const script = basename(tokens[1]);
  if (!["worklog.mjs", "snapshot-repository.mjs"].includes(script)) return null;
  if (command.includes("\n") || tokens.some((token) => dynamic(token) || /^[;&|<>]+$/u.test(token))) return false;
  if (script === "worklog.mjs" && [4, 5].includes(tokens.length) && ["path", "validate", "check", "metadata"].includes(tokens[2])) {
    return tokens[3].startsWith("-") ? false : tokens[3];
  }
  if (script === "worklog.mjs" && tokens.length === 6 && tokens[5] === "--harness" && ["path", "validate"].includes(tokens[2])) return tokens[3].startsWith("-") ? false : tokens[3];
  if (script === "snapshot-repository.mjs" && tokens.length === 3) return tokens[2].startsWith("-") ? false : tokens[2];
  return script === "worklog.mjs" && tokens.length === 3 && ["path", "validate", "check", "metadata"].includes(tokens[2]) ? null : false;
}

/**
 * 셸·JavaScript를 실행하지 않고 명시된 작업 디렉터리를 확인합니다.
 * @param {unknown} command 명령 또는 JSON exec 인수
 * @param {string|null} cwd 기본 작업 디렉터리
 * @returns {Set<string>} 절대 경로 집합
 */
export function command_directories(command, cwd) {
  command = joined_command(command);
  if (typeof command !== "string") return new Set();
  const args = parse_json(command); let paths = [];
  if (object(args)) {
    if (typeof args.workdir === "string") paths.push(args.workdir);
    command = Object.hasOwn(args, "cmd") ? args.cmd : command;
  }
  if (typeof command !== "string") return new Set();
  const target = literal_cli_repository(command);
  if (typeof target === "string") {
    if (paths.length) cwd = !isAbsolute(paths[0]) && cwd ? cwd + sep + paths[0] : paths[0];
    paths = [target];
  } else {
    for (const match of command.matchAll(/["']?workdir["']?\s*:\s*(["'])(.*?)\1/gu)) paths.push(match[2]);
    for (const match of command.matchAll(/\b(?:git\s+-C|cd)\s+("[^"]+"|'[^']+'|[^\s;|&]+)/gu)) paths.push(match[1]);
  }
  const directories = new Set();
  for (let value of paths.length ? paths : cwd ? [cwd] : []) {
    value = value.replace(/^["']+|["']+$/gu, "");
    if (dynamic(value) || !isAbsolute(value) && !cwd) continue;
    directories.add(canonical_path(isAbsolute(value) ? value : cwd + sep + value));
  }
  return directories;
}

/**
 * 명령의 명시 경로를 대상 저장소별 활동 범위로 분류합니다.
 * @param {unknown} command 명령
 * @param {string|null} cwd 기본 경로
 * @param {string} repository 대상 저장소
 * @returns {Set<boolean>} 대상·외부 범위
 */
export function command_scope(command, cwd, repository) {
  if (literal_cli_repository(command) === false) return new Set([false]);
  const root = canonical_path(repository);
  return new Set([...command_directories(command, cwd)].filter((path) => !ancestor(path, root)).map((path) => in_repository(path, repository)));
}

/**
 * 확인된 작업 트리와 외부 Git 활동을 턴에 표시합니다.
 * @param {object} turn 작업 트리 Set을 가진 턴
 * @param {Iterable<string>} paths 관측한 경로
 * @param {string} repository 대상 저장소
 * @param {boolean} [allow_root=true] 대상 작업 트리 기록 여부
 * @returns {void}
 */
export function mark_paths(turn, paths, repository, allow_root = true) {
  const root = canonical_path(repository), expected = git_identity(root);
  for (const value of paths) {
    const path = canonical_path(value);
    if (ancestor(path, root)) continue;
    const identity = git_identity(path);
    if (identity && expected && identity[1] === expected[1]) {
      if (allow_root) turn.worktrees.add(identity[0]);
      if (allow_root && /(?:^|\/)\.agents(?:\/|$)/u.test(path.slice(identity[0].length))) turn.categories.add("harness");
    } else if (identity && expected) turn.foreign_worktree = true;
  }
}

/**
 * 개인 식별정보 없이 해당 작업 트리의 HEAD checkout 시각을 읽습니다.
 * @param {string} repository 작업 트리 경로
 * @returns {[Array<[number,string]>,number]} checkout 이력·관측 종료 시각
 */
export function checkout_history(repository) {
  let output, current;
  try {
    output = git(["-C", repository, "reflog", "show", "--format=%gD%x00%gs", "--date=raw", "HEAD"]);
    current = git(["-C", repository, "branch", "--show-current"]).trim();
  } catch { return [[], 0]; }
  const events = [];
  for (const line of output.split(/\r?\n/u).reverse()) {
    const split = line.indexOf("\0"), selector = split < 0 ? line : line.slice(0, split), subject = split < 0 ? "" : line.slice(split + 1);
    const stamp = /\{(\d+) /u.exec(selector), change = /^checkout: moving from \S+ to (\S+)$/u.exec(subject);
    if (stamp && change) events.push([Number(stamp[1]) * 1000, change[1]]);
  }
  return [events, events.length && events.at(-1)[1] !== current ? events.at(-1)[0] : Date.now()];
}

/**
 * checkout의 1초 오차를 제외하고 턴 전체의 안정적 브랜치를 찾습니다.
 * @param {[Array<[number,string]>,number]} history checkout 이력
 * @param {number} start 시작 시각
 * @param {number|null} end 완료 시각
 * @returns {string|null} 확정 브랜치
 */
export function stable_checkout([events, observed_until], start, end) {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const [stamp, branch] = events[index];
    if (start < stamp + 1000) continue;
    const until = index + 1 < events.length ? events[index + 1][0] : observed_until;
    return (end ?? start) <= until && valid_branch(branch) ? branch : null;
  }
  return null;
}

/**
 * 완전히 관측한 완료 구간에서 가능한 브랜치 집합만 반환합니다.
 * @param {[Array<[number,string]>,number]} history checkout 이력
 * @param {number|null} start 시작 시각
 * @param {number|null} end 완료 시각
 * @returns {Set<string>} 보수적인 후보 집합
 */
export function checkout_candidates([events, observed_until], start, end) {
  if (start == null || end == null || end < start || !events.length || start < events[0][0] + 1000 || end > observed_until
    || events.some(([stamp], index) => index > 0 && stamp < events[index - 1][0])) return new Set();
  const candidates = new Set();
  events.forEach(([stamp, branch], index) => {
    const until = index + 1 < events.length ? events[index + 1][0] + 1000 : observed_until;
    if (end >= stamp && (start < until || index + 1 === events.length && start === until)) candidates.add(branch);
  });
  return candidates.size && [...candidates].every(valid_branch) ? candidates : new Set();
}

/**
 * 중첩 JSON 및 도구 출력에서 문자열만 읽습니다.
 * @param {unknown} value 도구 출력
 * @returns {string[]} 관측 문자열
 */
export function output_strings(value) {
  if (typeof value === "string") {
    try { const parsed = JSON.parse(value); return typeof parsed === "string" ? [parsed] : output_strings(parsed); }
    catch {
      const nested = [];
      for (const line of value.split(/\r?\n/u)) {
        if (line.startsWith("{") || line.startsWith("[")) { try { nested.push(...output_strings(JSON.parse(line))); } catch { /* 일반 출력 */ } }
      }
      return [value, ...nested];
    }
  }
  if (Array.isArray(value)) return value.flatMap(output_strings);
  if (object(value)) return Object.values(value).flatMap(output_strings);
  return [];
}

/**
 * 표식 없는 출력의 근거가 단일 리터럴 현재 브랜치 조회인지 확인합니다.
 * @param {unknown} command 명령
 * @returns {boolean} 단일 Git 조회 여부
 */
export function literal_current_branch_query(command) {
  command = json_command(command); let tokens = [];
  for (let index = 0; index < 3; index += 1) {
    if (Array.isArray(command)) tokens = command;
    else if (typeof command === "string") {
      if (/[\r\n]/u.test(command.trim())) return false;
      try { tokens = shell_tokens(command); } catch { return false; }
    } else return false;
    if (tokens.length === 3 && ["sh", "bash", "zsh"].includes(basename(tokens[0])) && ["-c", "-lc"].includes(tokens[1])) { command = tokens[2]; continue; }
    break;
  }
  if (!tokens.length || tokens.some((token) => typeof token !== "string" || dynamic(token)) || basename(tokens[0]) !== "git") return false;
  let args = tokens.slice(1);
  while (args.length && ["-C", "--no-pager", "--no-optional-locks"].includes(args[0])) {
    const length = args[0] === "-C" ? 2 : 1;
    if (args.length < length) return false;
    args = args.slice(length);
  }
  return [["branch", "--show-current"], ["rev-parse", "--abbrev-ref", "HEAD"], ["symbolic-ref", "--short", "HEAD"], ["symbolic-ref", "-q", "--short", "HEAD"]]
    .some((expected) => JSON.stringify(expected) === JSON.stringify(args));
}

/**
 * 따옴표 안 프로그램을 실행하지 않고 실제 리터럴 Git 조회 종류를 구분합니다.
 * @param {unknown} command 명령
 * @returns {Set<string>} 허용한 조회 종류
 */
export function literal_git_queries(command) {
  command = json_command(command); let tokens = [];
  for (let index = 0; index < 3; index += 1) {
    try { tokens = Array.isArray(command) ? command : shell_tokens(command); } catch { return new Set(); }
    if (tokens.length === 3 && ["sh", "bash", "zsh"].includes(basename(tokens[0])) && ["-c", "-lc"].includes(tokens[1])) { command = tokens[2]; continue; }
    break;
  }
  if (typeof command !== "string") command = tokens.map((token) => quote_shell(String(token))).join(" ");
  try { tokens = shell_tokens(command, { punctuation: ";&|<>()\n", whitespace: " \t\r", comments: true }); }
  catch { return new Set(); }
  if (tokens.some((token) => token.includes("<<"))) return new Set();
  const commands = []; let current = [];
  for (const token of [...tokens, ";"]) {
    if (/^[;&|\n]+$/u.test(token)) {
      if (current.length) commands.push([current, token.trim() || "\n"]);
      current = [];
    } else current.push(token);
  }
  let terminal_start = commands.length - 1;
  while (terminal_start > 0 && ["&&", "||"].includes(commands[terminal_start - 1][1])) terminal_start -= 1;
  const terminal_and = commands.slice(terminal_start, -1).every(([, separator]) => separator === "&&"), queries = new Set();
  for (let index = 0; index < commands.length; index += 1) {
    const [parts] = commands[index], conditional = index > 0 && ["&&", "||"].includes(commands[index - 1][1]);
    if (conditional && !(terminal_and && index >= terminal_start)) continue;
    if (!parts.length || basename(parts[0]) !== "git" || parts.some((token) => dynamic(token) || ["<", ">", ">>", "(", ")"].includes(token))) continue;
    let args = parts.slice(1);
    while (args.length) {
      if (["-C", "-c", "--git-dir", "--work-tree"].includes(args[0])) args = args.length >= 2 ? args.slice(2) : [];
      else if (["--no-pager", "--paginate", "--no-optional-locks"].includes(args[0]) || args[0].startsWith("--git-dir=") || args[0].startsWith("--work-tree=")) args = args.slice(1);
      else break;
    }
    if (!args.length) continue;
    const [subcommand, ...options] = args;
    if (subcommand === "status") {
      const short = options.some((option) => option === "--short" || option.startsWith("--porcelain") || /^-[A-Za-z]*s[A-Za-z]*$/u.test(option));
      const branch = options.includes("--branch") || options.some((option) => /^-[A-Za-z]*b[A-Za-z]*$/u.test(option));
      if (branch) queries.add("short_status");
      if (!short) queries.add("long_status");
    } else if (subcommand === "branch") {
      const listing = new Set(["-a", "-r", "-v", "-vv", "--all", "--remotes", "--verbose", "--list", "--no-color"]);
      if (!options.length || options.every((option) => listing.has(option))) queries.add("branch_list");
    } else if (subcommand === "log") queries.add("log");
    else if (["checkout", "switch"].includes(subcommand)) queries.add("switch");
  }
  return queries;
}

/**
 * 성공한 대상 저장소 Git 출력의 현재 브랜치 표식만 읽습니다.
 * @param {unknown} command 명령
 * @param {unknown} output 출력
 * @param {string|null} [repository=null] 대상 저장소
 * @param {string|null} [cwd=null] 기본 작업 디렉터리
 * @param {number} [exit_code=0] 종료 코드
 * @returns {string|null} 확정·미확정 표식 또는 근거 없음
 */
export function observed_branch(command, output, repository = null, cwd = null, exit_code = 0) {
  command = joined_command(command);
  if (exit_code !== 0 || typeof command !== "string" || !/\bgit\b/u.test(command)) return null;
  const scope = repository === null ? null : command_scope(command, cwd, repository);
  if (scope && !(scope.size === 1 && scope.has(true))) return null;
  const queries = literal_git_queries(command), bare_query = literal_current_branch_query(command);
  if (!queries.size && !bare_query) return null;
  const marked = [], bare = []; let detached = false;
  for (const text of output_strings(output)) {
    for (let line of text.split(/\r?\n/u)) {
      line = line.trim();
      if (queries.has("log")) { const head = /\bHEAD\s*->\s*([^\s,)]+)/u.exec(line); if (head && valid_branch(head[1])) marked.push(head[1]); }
      let marker = null;
      if (queries.has("short_status")) {
        marker = /^## (\S+?)(?:\.\.\.\S+)?(?: \[(?:ahead \d+(?:, behind \d+)?|behind \d+(?:, ahead \d+)?|gone)\])?$/u.exec(line);
        detached ||= /^## HEAD \(no branch\)$/u.test(line);
      }
      if (!marker && queries.has("long_status")) { marker = /^On branch (\S+)$/u.exec(line); detached ||= /^HEAD detached (?:at|from) \S+$/u.test(line); }
      if (!marker && queries.has("branch_list")) { marker = /^\* (\S+)(?:\s+[0-9a-f]{7,40}(?:\s+.*)?)?$/u.exec(line); detached ||= line.startsWith("* (HEAD detached "); }
      const change = queries.has("switch") ? /^(?:Switched to (?:a new )?branch|Already on) ['"]([^'"]+)['"]$/u.exec(line) : null;
      if (marker || change) { const branch = (marker ?? change)[1].split("...")[0]; if (valid_branch(branch)) marked.push(branch); }
      else if (bare_query && valid_branch(line)) bare.push(line);
    }
  }
  const found = marked.length ? marked : bare;
  return new Set(found).size === 1 && !detached ? found.at(-1) : found.length ? UNRESOLVED_BRANCH : null;
}

function json_prefix(value) {
  let quoted = false, escaped = false, depth = 0;
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if (quoted) { if (escaped) escaped = false; else if (char === "\\") escaped = true; else if (char === '"') quoted = false; }
    else if (char === '"') quoted = true;
    else if (char === "{" || char === "[") depth += 1;
    else if (char === "}" || char === "]") { depth -= 1; if (!depth) return JSON.parse(value.slice(0, index + 1)); }
  }
  throw new SyntaxError("완료되지 않은 JSON입니다");
}

/**
 * JSON으로 감싼 도구 출력과 JSON 블록의 객체를 읽습니다.
 * @param {unknown} value 도구 출력
 * @returns {Generator<object>} 중첩 객체
 */
export function* output_objects(value) {
  if (typeof value === "string") {
    let parsed;
    try { parsed = JSON.parse(value); }
    catch {
      for (const match of value.matchAll(/^[ \t]*[\[{]/gmu)) {
        try { yield* output_objects(json_prefix(value.slice(match.index).trimStart())); } catch { /* 일반 출력 */ }
      }
      return;
    }
    if (typeof parsed !== "string") yield* output_objects(parsed);
  } else if (Array.isArray(value)) { for (const item of value) yield* output_objects(item); }
  else if (object(value)) { yield value; for (const item of Object.values(value)) yield* output_objects(item); }
}

/**
 * 하네스 CLI가 반환한 저장소 식별자와 브랜치만 근거로 사용합니다.
 * @param {unknown} command CLI 명령
 * @param {unknown} output CLI 출력
 * @param {string} repository 대상 저장소
 * @param {string|null} [cwd=null] 기본 작업 디렉터리
 * @returns {Set<string>} 명시 작업 브랜치
 */
export function tool_branches(command, output, repository, cwd = null) {
  if (!/\bnode\s+["']?[^\s"';|&]*?(?:worklog\.mjs["']?\s+(?:path|validate|check)\b|snapshot-repository\.mjs(?:["']?\s|$))/u.test(String(command))) return new Set();
  const result = new Set();
  for (const item of output_objects(output)) {
    const matching = item.repository === basename(repository) && !command_scope(command, cwd, repository).has(false)
      || typeof item.repository === "string" && isAbsolute(item.repository) && in_repository(item.repository, repository);
    if (matching && typeof item.branch === "string" && valid_branch(item.branch) && (Object.hasOwn(item, "status") ? item.status : "OK") === "OK") result.add(item.branch);
  }
  return result;
}

/**
 * 완료된 소스 변경과 대상 저장소의 중앙 worklog 변경을 분리합니다.
 * @param {object} value 파일 변경 이벤트
 * @param {string} repository 대상 저장소
 * @param {string|null} cwd 기본 작업 디렉터리
 * @param {Map<string,string>|object|null} worklog_names 파일명·브랜치 매핑
 * @param {string} worklogs 대상 중앙 worklog 디렉터리
 * @param {object|null} [turn=null] 작업 트리 정보를 갱신할 턴
 * @returns {[boolean,Set<string>]} 대상 활동·작업 브랜치
 */
export function file_evidence(value, repository, cwd, worklog_names, worklogs, turn = null) {
  let scoped = false; const branches = new Set();
  if (value.status !== "completed") return [scoped, branches];
  let changes = value.changes ?? [];
  if (object(changes)) changes = Object.entries(changes).map(([path, kind]) => ({ path, kind }));
  for (const change of changes) {
    if (!change.path) continue;
    if (!isAbsolute(change.path) && !cwd) continue;
    const path = canonical_path(isAbsolute(change.path) ? change.path : cwd + sep + change.path);
    const central = dirname(path) === worklogs && extname(path) === ".md";
    if (!central && extname(path) === ".md" && ancestor(dirname(worklogs), path)) { if (turn) turn.foreign_worktree = true; continue; }
    if (!central) { if (turn) mark_paths(turn, [path], repository); if (!in_repository(path, repository)) continue; }
    scoped = true;
    if (turn) {
      const identity = git_identity(path);
      const relative = identity ? path.slice(identity[0].length + 1) : "";
      turn.categories.add((central ? basename(dirname(path)).endsWith("-harness") : relative === "AGENTS.md" || relative.startsWith(".agents/")) ? "harness" : "repository");
    }
    const kind = change.kind || {};
    if (!central || kind.type === "delete" || kind.move_path) continue;
    let branch = worklog_names instanceof Map ? worklog_names.get(basename(path)) : worklog_names?.[basename(path)];
    if (!branch) {
      const diff = change.diff || kind.unified_diff || kind.content || "", matching = new Set();
      for (const match of diff.matchAll(/^[+ ]?# Worklog: (.+)$/gmu)) {
        if (valid_branch(match[1]) && worklogFilename(match[1]) === basename(path)) matching.add(match[1]);
      }
      branch = matching.size === 1 ? matching.values().next().value : UNRESOLVED_BRANCH;
    }
    branches.add(branch);
  }
  return [scoped, branches];
}

/**
 * 실행 성공·대상 저장소·명시 worklog 대상을 분리해 근거를 반환합니다.
 * @param {unknown} command 명령
 * @param {unknown} output 출력
 * @param {string} repository 대상 저장소
 * @param {string|null} cwd 기본 작업 디렉터리
 * @param {number} [exit_code=0] 종료 코드
 * @returns {[boolean,string|null,Set<string>,boolean]} 활동·관측 브랜치·명시 대상·전환 여부
 */
export function command_evidence(command, output, repository, cwd, exit_code = 0) {
  let scoped = command_scope(command, cwd, repository).has(true);
  const failed = [...output_objects(output)].some((item) => {
    const code = Object.hasOwn(item, "exit_code") ? item.exit_code : Object.hasOwn(item, "exitCode") ? item.exitCode : 0;
    return code !== 0 && code !== null;
  });
  if (exit_code !== 0 || failed) return [scoped, null, new Set(), false];
  let targets = tool_branches(command, output, repository, cwd), branch = observed_branch(command, output, repository, cwd);
  scoped ||= Boolean(targets.size);
  if (/\bnode\s+[^\s]*snapshot-repository\.mjs\b/u.test(String(command)) && targets.size) { branch = targets.size === 1 ? targets.values().next().value : UNRESOLVED_BRANCH; targets = new Set(); }
  const switched = Boolean(branch && /\bgit\b.*\b(?:checkout|switch)\b/u.test(String(command)));
  return [scoped, branch, targets, switched];
}

// SQLite 근거: 읽기 전용 CLI 조회와 응답·오류·프로세스 경계.
const QUERY_TIMEOUT_MS = 30_000;
const MAX_QUERY_BYTES = 128 * 1024 * 1024;

/** Report database access failures without including paths, SQL, or source records. */
export class SqliteReadError extends Error {
  constructor() {
    super("SQLite 세션 자료를 읽을 수 없습니다");
    this.code = "ERR_SQLITE_READ";
  }
}

/** Bind scalar query values as SQL literals; UTF-8 hex text cannot introduce SQL or CLI commands. */
function bind(sql, parameters) {
  let position = 0;
  const statement = sql.replace(/\?/gu, () => {
    if (position >= parameters.length) throw new TypeError("SQLite 조회 인자 수가 일치하지 않습니다");
    const value = parameters[position++];
    if (value === null) return "NULL";
    if (typeof value === "string") return `CAST(X'${Buffer.from(value, "utf8").toString("hex")}' AS TEXT)`;
    if (typeof value === "bigint") return String(value);
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
    throw new TypeError("SQLite 조회 인자는 문자열·숫자·null만 허용합니다");
  });
  if (position !== parameters.length) throw new TypeError("SQLite 조회 인자 수가 일치하지 않습니다");
  return statement;
}

/**
 * Open one persistent, read-only sqlite3 CLI process using Node.js APIs.
 * query() accepts trusted SELECT/PRAGMA SQL with scalar ? values and returns row objects.
 * exec() executes trusted configuration statements; close() releases the process.
 * User startup files, shells, raw stderr, and writes to the source database are excluded.
 */
export async function openReadonlySqlite(path) {
  const child = spawn("sqlite3", ["-batch", "-bail", "-json", "-init", devNull, "-readonly", "--", resolve(path)], {
    shell: false,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const requests = [];
  let current = null, failed = false, closed = false, closing = false, output = "", bytes = 0;
  let finishClose;
  const completed = new Promise((resolveClose) => { finishClose = resolveClose; });
  const fail = () => {
    if (failed) return;
    failed = true;
    if (current) { clearTimeout(current.timer); current.reject(new SqliteReadError()); current = null; }
    for (const request of requests.splice(0)) request.reject(new SqliteReadError());
    child.kill();
  };
  const next = () => {
    if (current || failed || closed) return;
    if (!requests.length) { if (closing) child.stdin.end(); return; }
    current = requests.shift();
    output = "";
    bytes = 0;
    current.timer = setTimeout(fail, QUERY_TIMEOUT_MS);
    child.stdin.write(`${current.sql.trim().replace(/;+$/u, "")};\n.print ${current.marker}\n`, (error) => { if (error) fail(); });
  };
  child.stdout.on("data", (chunk) => {
    if (!current || failed) return;
    bytes += chunk.length;
    if (bytes > MAX_QUERY_BYTES) { fail(); return; }
    try { output += decoder.decode(chunk, { stream: true }); } catch { fail(); return; }
    const marker = new RegExp(`(?:^|\\r?\\n)${current.marker}\\r?\\n$`, "u").exec(output);
    if (!marker) return;
    const text = output.slice(0, marker.index).trim();
    let rows;
    try {
      rows = text ? JSON.parse(text, (_key, value) => {
        if (typeof value === "number" && (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))) throw new RangeError("SQLite 숫자 범위 초과");
        return value;
      }) : [];
    } catch { fail(); return; }
    if (!Array.isArray(rows)) { fail(); return; }
    const request = current;
    clearTimeout(request.timer);
    current = null;
    request.resolve(rows);
    next();
  });
  // Drain stderr without retaining or exposing source paths and records.
  child.stderr.on("data", () => {});
  child.stdin.on("error", fail);
  child.on("error", fail);
  child.on("close", (code) => {
    closed = true;
    if (code !== 0 || current || requests.length) fail();
    finishClose();
  });
  const query = (sql, parameters = []) => {
    if (failed || closed || closing) return Promise.reject(new SqliteReadError());
    const statement = bind(sql, parameters);
    return new Promise((resolveQuery, rejectQuery) => {
      requests.push({ sql: statement, marker: `WORKLOG_END_${randomBytes(24).toString("hex")}`, resolve: resolveQuery, reject: rejectQuery });
      next();
    });
  };
  const close = async () => {
    if (!closing) { closing = true; next(); }
    const timer = setTimeout(() => { child.kill("SIGKILL"); }, 5_000);
    try { await completed; } finally { clearTimeout(timer); }
  };
  try {
    // The CLI timeout command is silent, unlike the result-producing busy_timeout PRAGMA.
    await query("PRAGMA query_only=ON");
    child.stdin.write(".timeout 5000\n");
  } catch (error) { await close(); throw error; }
  return { query, exec: query, close };
}

// 세션 수집: SQLite·JSONL 입력을 날짜별 집계에 사용할 지표와 근거로 정규화.
const ZONE_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const CONTEXT = /^(?:<skill>|<environment_context>|<external_codex_apps_open_page>|# AGENTS\.md instructions|<turn_aborted>)/u;
const TEXT_TYPES = new Set(["text", "Text", "input_text", "output_text"]);
const FILE_TYPES = new Set(["image", "localImage", "local_image", "input_image", "file", "input_file", "fileAttachment"]);
const ATTACHED_TEXT_TYPES = new Set(["textAttachment", "text_attachment", "input_text_attachment"]);

/** Convert runtime ISO/epoch timestamps to epoch milliseconds, or null for invalid input. */
export function instant(value) {
  if (typeof value === "number" || typeof value === "boolean") {
    const number = Number(value);
    return Number.isFinite(number) ? Math.trunc(number > 10_000_000_000 ? number : number * 1000) : null;
  }
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}(?:[T ]|$)/u.test(value)) return null;
  const date = value.slice(0, 10), calendar = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(calendar) || new Date(calendar).toISOString().slice(0, 10) !== date) return null;
  const normalized = /^\d{4}-\d{2}-\d{2}$/u.test(value) ? `${value}T00:00:00` : value;
  const stamp = Date.parse(normalized);
  return Number.isFinite(stamp) ? Math.trunc(stamp) : null;
}

/** Recover a missing SQLite start only from elapsed duration and matching item timestamps. */
export function database_turn_bounds(row, item_bounds = null) {
  const start = instant(row.started_at), end = instant(row.completed_at);
  if (start !== null || row.started_at !== null || end === null || !Object.hasOwn(row, "duration_ms")) return [start, end];
  const duration = row.duration_ms;
  if (!["completed", "interrupted", "failed"].includes(row.status)
      || !Number.isInteger(duration) || duration < 0 || duration > end || item_bounds === null
      || (Object.hasOwn(row, "_duration_type") && row._duration_type !== "integer")) return [null, end];
  const [first, last] = item_bounds;
  if (!Number.isInteger(first) || !Number.isInteger(last) || first > last) return [null, end];
  const derived = end - duration;
  const tolerance = Number.isInteger(row.completed_at) && row.completed_at < 10_000_000_000
    && (!Object.hasOwn(row, "_completed_at_type") || row._completed_at_type === "integer") ? 999 : 0;
  if (first < derived - tolerance || last > end + tolerance) return [null, end];
  return [derived, end];
}

/** Return the fixed Asia/Seoul calendar date of an epoch-millisecond instant. */
export function day(value) {
  return new Date(value + ZONE_OFFSET_MS).toISOString().slice(0, 10);
}

/** Return a valid calendar date's fixed Asia/Seoul midnight bounds; reject invalid dates. */
export function bounds(date) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(date)) throw new RangeError("유효한 작업 일자가 필요합니다");
  const utc = Date.parse(`${date}T00:00:00.000Z`);
  if (!Number.isFinite(utc) || new Date(utc).toISOString().slice(0, 10) !== date) throw new RangeError("유효한 작업 일자가 필요합니다");
  return [utc - ZONE_OFFSET_MS, utc - ZONE_OFFSET_MS + DAY_MS];
}

/** Exclude explicit subagent sources while preserving the source formats used by local sessions. */
export function primary(source) {
  if (typeof source === "string") {
    try { source = JSON.parse(source); } catch { /* Literal source names are valid. */ }
  }
  return !(source !== null && typeof source === "object" && !Array.isArray(source) && Object.hasOwn(source, "subagent"));
}

/** Count body UTF-8 bytes and explicit file attachments, retaining no message content. */
export function message_metrics(content, kinds = null) {
  if (!Array.isArray(content)) return null;
  const texts = [];
  let attached_files = 0, known = true;
  for (const [index, part] of content.entries()) {
    const kind = Array.isArray(kinds) && index < kinds.length ? kinds[index] : null;
    if (part === null || typeof part !== "object" || Array.isArray(part)) throw new TypeError("잘못된 메시지 항목 형식입니다");
    const part_type = part.type;
    // 첨부만 보낸 메시지도 입력 한 건으로 남기되 첨부 본문은 0 byte로 처리한다.
    if (ATTACHED_TEXT_TYPES.has(part_type) || ["user.text_attachment", "user.textAttachment"].includes(kind)) texts.push("");
    else if (FILE_TYPES.has(part_type) || ["user.image", "user.file"].includes(kind)) attached_files += 1;
    else if (TEXT_TYPES.has(part_type) && (kind === null || kind === "user.text")) texts.push(Object.hasOwn(part, "text") ? part.text : "");
    else if (kind === null || kind.startsWith("user.")) known = false;
  }
  if (texts.some((text) => typeof text !== "string")) throw new TypeError("잘못된 메시지 본문 형식입니다");
  let text = texts.join("");
  const reply = /^\s*<send_user_message_question_reply>\s*([\s\S]*?)\s*<\/send_user_message_question_reply>\s*$/u.exec(text);
  if (reply) {
    try {
      const answers = JSON.parse(reply[1]);
      if (!Array.isArray(answers) || answers.some((item) => typeof item?.answer !== "string")) throw new TypeError("invalid question reply");
      text = answers.map((item) => item.answer).join("");
    } catch { known = false; }
  }
  if (CONTEXT.test(text.trim()) || (known && !texts.length && !attached_files)) return null;
  return { bytes: known ? Buffer.byteLength(text, "utf8") : null, file_attachments: attached_files, known };
}

/** Create one turn's numeric metrics and repository evidence containers. */
export function new_turn(tid) {
  return { id: tid, start: null, end: null, lastActivity: null, messages: new Map(), observations: [], targets: new Set(), switched: false,
    worktrees: new Set(), categories: new Set(), foreign_worktree: false, pauses: [], uncertain: false, scoped: false };
}

// 입력·통계·환경 이벤트는 실행 근거가 아니다. 종료가 확인되면 실제 종료가 항상 우선한다.
function observeActivity(turn, stamp) {
  if (stamp !== null && stamp <= Date.now() && stamp > (turn.lastActivity ?? 0)) turn.lastActivity = stamp;
}

/** Merge session identity, trusting initial branch metadata only inside the target Git repository. */
export function session_record(sessions, sid, cwd, branch, repository) {
  const native = in_repository(cwd, repository), origin_related = related(cwd, repository);
  if (!sessions.has(sid)) sessions.set(sid, { branch: native ? branch ?? null : null, turns: new Map(), scoped: native,
    origin_native: native, origin_related });
  const session = sessions.get(sid);
  session.scoped ||= native;
  session.origin_native ||= native;
  session.origin_related ||= origin_related;
  if (native) session.branch ||= branch ?? null;
  return session;
}

/** Select the greatest numeric database suffix without following symbolic links. */
export function latest(root, pattern) {
  const escaped = pattern.split("*").map((part) => part.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")).join(".*");
  const match = new RegExp(`^${escaped}$`, "u");
  let entries;
  try { entries = readdirSync(root, { withFileTypes: true }); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
  const files = entries.filter((entry) => !entry.isSymbolicLink() && match.test(entry.name))
    .map((entry) => ({ path: join(root, entry.name), suffix: /_(\d+)\.[^.]+$/u.exec(entry.name)?.[1] }))
    .filter((entry) => entry.suffix !== undefined);
  return files.reduce((best, entry) => best === null || BigInt(entry.suffix) > BigInt(best.suffix) ? entry : best, null)?.path ?? null;
}

/** Anchor a command cwd to its recorded session; preserve symlink/.. segments and return null without an absolute base. */
function command_cwd(value, base) {
  const path = value || base;
  if (typeof path !== "string") return null;
  if (isAbsolute(path)) return path;
  return typeof base === "string" && isAbsolute(base) ? base + sep + path : null;
}

/** Read both SQLite sources in read-only/query-only mode, preserving JSONL fallback on database errors. */
export async function database(root, repository, lower, upper, sessions, diagnostics, worklog_names, worklogs) {
  const connections = [];
  try {
    const state = latest(root, "state_*.sqlite"), history = latest(root, "thread_history_*.sqlite");
    if (!state || !history) return;
    for (const path of [state, history]) {
      const connection = await openReadonlySqlite(path);
      connections.push(connection);
    }
    const [state_db, history_db] = connections;
    const has_duration = (await history_db.query("PRAGMA table_info(thread_turns)")).some((column) => column.name === "duration_ms");
    const turns = `SELECT *,typeof(completed_at) AS _completed_at_type${has_duration ? ",typeof(duration_ms) AS _duration_type" : ""} FROM thread_turns WHERE thread_id=? ORDER BY rollout_ordinal`;
    const item_range = "SELECT min(created_at_ms) AS first,max(created_at_ms) AS last,typeof(min(created_at_ms)) AS first_type,typeof(max(created_at_ms)) AS last_type FROM thread_items WHERE thread_id=? AND turn_id=?";
    const items = "SELECT hex(CAST(item_json AS BLOB)) AS item_json_hex,created_at_ms FROM thread_items WHERE thread_id=? AND turn_id=? ORDER BY rollout_ordinal";
    for (const meta of await state_db.query("SELECT id,cwd,source,git_branch FROM threads")) {
      if (!primary(meta.source)) continue;
      const session = session_record(sessions, meta.id, meta.cwd, meta.git_branch, repository);
      let invalid_items = 0;
      for (const row of await history_db.query(turns, [meta.id])) {
        let item_bounds = null;
        if (row.started_at === null && Object.hasOwn(row, "duration_ms")) {
          const [range] = await history_db.query(item_range, [meta.id, row.turn_id]);
          if (range.first_type === "integer" && range.last_type === "integer") item_bounds = [range.first, range.last];
        }
        const [start, end] = database_turn_bounds(row, item_bounds);
        if (start === null || start >= upper || (end !== null && end < lower)) continue;
        if (!session.turns.has(row.turn_id)) session.turns.set(row.turn_id, new_turn(row.turn_id));
        const turn = session.turns.get(row.turn_id);
        Object.assign(turn, { start, end });
        for (const item of await history_db.query(items, [meta.id, row.turn_id])) {
          try {
            const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(item.item_json_hex, "hex")));
            if (end === null && ["commandExecution", "fileChange", "agentMessage", "reasoning", "mcpToolCall", "webSearch"].includes(value.type)) {
              observeActivity(turn, instant(item.created_at_ms));
            }
            if (value.type === "userMessage") {
              const metrics = message_metrics(value.content);
              if (metrics !== null) {
                if (!turn.messages.has("database")) turn.messages.set("database", []);
                turn.messages.get("database").push([value.id ?? null, instant(item.created_at_ms), metrics]);
              }
            } else if (value.type === "commandExecution") {
              const cwd = command_cwd(value.cwd, meta.cwd);
              const [scoped, branch, targets, switched] = command_evidence(value.command, value.aggregatedOutput, repository, cwd, value.exitCode ?? 0);
              session.scoped ||= scoped;
              turn.scoped ||= scoped;
              mark_paths(turn, command_directories(value.command, cwd), repository, scoped);
              for (const target of targets) turn.targets.add(target);
              turn.switched ||= switched;
              if (branch) turn.observations.push([instant(item.created_at_ms) || start, branch]);
            } else if (value.type === "fileChange") {
              const [scoped, branches] = file_evidence(value, repository, meta.cwd, worklog_names, worklogs, turn);
              session.scoped ||= scoped;
              turn.scoped ||= scoped;
              for (const branch of branches) turn.targets.add(branch);
            }
          } catch (error) {
            if (!(error instanceof SyntaxError || error instanceof TypeError || error instanceof RangeError)) throw error;
            invalid_items += 1;
          }
        }
      }
      if (session.scoped) diagnostics.invalid_items += invalid_items;
    }
  } catch (error) {
    if (!(error?.code?.startsWith("ERR_SQLITE") || ["ENOENT", "EACCES", "EISDIR", "ENOTDIR"].includes(error?.code))) throw error;
    diagnostics.database_errors += 1;
  } finally {
    await Promise.all(connections.map((connection) => connection.close()));
  }
}

/** Report UTF-8 and I/O input failures before canonical metadata can be changed. */
export class SessionReadError extends Error {}

/** Validate UTF-8 while streaming every line, including excluded subagents, without saving raw content. */
async function read_session(path, consume) {
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const output = new PassThrough();
  const streams = [createReadStream(path), output];
  const completed = pipeline(...streams);
  completed.catch(() => {});
  let failure = null;
  let pending = "", scanned = 0;
  const consume_lines = (final) => {
    let start = 0;
    for (; scanned < pending.length; scanned += 1) {
      const character = pending[scanned];
      if (character !== "\n" && character !== "\r") continue;
      if (character === "\r" && scanned + 1 === pending.length && !final) break;
      consume(pending.slice(start, scanned));
      if (character === "\r" && pending[scanned + 1] === "\n") scanned += 1;
      start = scanned + 1;
    }
    pending = pending.slice(start);
    scanned -= start;
    if (final && pending) { consume(pending); pending = ""; scanned = 0; }
  };
  try {
    // readline also splits U+2028/U+2029, which are valid characters inside JSON strings.
    for await (const chunk of output) {
      pending += decoder.decode(chunk, { stream: true });
      consume_lines(false);
    }
    pending += decoder.decode();
    consume_lines(true);
  } catch (error) { failure = error; }
  finally {
    for (const stream of streams) stream.destroy(failure ?? undefined);
    try { await completed; } catch (error) { failure ||= error; }
  }
  if (failure) throw new SessionReadError("세션 읽기 실패: 원본 메타데이터를 보존했습니다", { cause: failure });
}

/** Enumerate source files recursively without following file or directory symbolic links. */
function session_paths(root) {
  const paths = [];
  for (const directory of ["sessions", "archived_sessions"]) {
    const directory_paths = [];
    const pending = [join(root, directory)];
    while (pending.length) {
      const path = pending.pop();
      let entries;
      try {
        if (lstatSync(path).isSymbolicLink()) continue;
        entries = readdirSync(path, { withFileTypes: true });
      }
      catch (error) { if (error.code === "ENOENT") continue; throw error; }
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        const child = join(path, entry.name);
        if (entry.isDirectory()) pending.push(child);
        else if (entry.isFile() && /\.jsonl$/u.test(entry.name)) directory_paths.push(child);
      }
    }
    paths.push(...directory_paths.sort());
  }
  return paths;
}

/** Stream uncompressed JSONL session evidence without reading archived compressed data. */
export async function jsonl(root, repository, lower, upper, sessions, diagnostics, worklog_names, worklogs) {
  for (const path of session_paths(root)) {
    let first = true, session = null, meta = null, current = null, invalid_items = 0, invalid_meta = false;
    const calls = new Map();
    try {
      await read_session(path, (line) => {
        if (first) {
          first = false;
          try {
            const row = JSON.parse(line);
            meta = row.payload ?? {};
            if (row.type !== "session_meta" || !primary(meta.source)) return;
            const sid = meta.session_id || meta.id;
            if (sid) session = session_record(sessions, sid, meta.cwd, meta.git?.branch, repository);
          } catch (error) {
            if (!(error instanceof SyntaxError || error instanceof TypeError)) throw error;
            invalid_meta = true;
          }
          return;
        }
        if (!session) return;
        try {
          const row = JSON.parse(line), payload = row.payload ?? {}, subtype = payload.type, stamp = instant(row.timestamp);
          if (subtype === "task_started") {
            current = payload.turn_id;
            if (current) {
              if (!session.turns.has(current)) session.turns.set(current, new_turn(current));
              const turn = session.turns.get(current);
              turn.start = instant(payload.started_at) || stamp || turn.start;
            }
          }
          const tid = payload.turn_id || payload.internal_chat_message_metadata_passthrough?.turn_id || current;
          if (!tid) return;
          if (!session.turns.has(tid)) session.turns.set(tid, new_turn(tid));
          const turn = session.turns.get(tid);
          if (["task_complete", "turn_aborted"].includes(subtype)) turn.end = instant(payload.completed_at) || stamp || turn.end;
          if (turn.end === null && (
            row.type === "response_item" && (["function_call", "custom_tool_call", "function_call_output", "custom_tool_call_output", "reasoning"].includes(subtype)
              || subtype === "message" && payload.role === "assistant")
            || row.type === "event_msg" && (["agent_message", "agent_reasoning", "exec_command_end", "patch_apply_end"].includes(subtype)
              || subtype === "item_completed" && ["CommandExecution", "FileChange", "AgentMessage", "Reasoning", "McpToolCall", "WebSearch"].includes(payload.item?.type))
          )) observeActivity(turn, stamp);
          if (stamp !== null && !(lower <= stamp && stamp < upper)) return;
          let message = null;
          if (row.type === "response_item" && subtype === "message" && payload.role === "user") {
            const metrics = message_metrics(payload.content, payload.internal_chat_message_metadata_passthrough?.content_item_kinds);
            if (metrics !== null) message = ["response", payload.id ?? null, metrics];
          } else if (row.type === "event_msg" && subtype === "user_message") {
            const metrics = message_metrics([{ type: "text", text: payload.message ?? "" }]);
            if (metrics !== null) {
              metrics.file_attachments += (payload.images || []).length + (payload.local_images || []).length;
              message = ["legacy", payload.id ?? null, metrics];
            }
          } else if (row.type === "event_msg" && subtype === "item_completed") {
            const item = payload.item ?? {};
            if (item.type === "UserMessage") {
              const metrics = message_metrics(item.content);
              if (metrics !== null) message = ["item", item.id ?? null, metrics];
            } else if (item.type === "CommandExecution") {
              const cwd = command_cwd(item.cwd, meta.cwd);
              const [scoped, branch, targets, switched] = command_evidence(item.command, item.stdout || item.aggregatedOutput, repository, cwd, item.exit_code ?? item.exitCode ?? 0);
              session.scoped ||= scoped;
              turn.scoped ||= scoped;
              mark_paths(turn, command_directories(item.command, cwd), repository, scoped);
              for (const target of targets) turn.targets.add(target);
              turn.switched ||= switched;
              if (branch) turn.observations.push([stamp || turn.start || lower, branch]);
            } else if (item.type === "FileChange") {
              const [scoped, branches] = file_evidence(item, repository, meta.cwd, worklog_names, worklogs, turn);
              session.scoped ||= scoped;
              turn.scoped ||= scoped;
              for (const branch of branches) turn.targets.add(branch);
            }
          } else if (row.type === "response_item" && ["function_call", "custom_tool_call"].includes(subtype)) {
            const command = payload.arguments || payload.input || "", name = payload.name ?? "";
            calls.set(payload.call_id, [command, name, stamp, turn]);
            if (String(name).toLowerCase().includes("approval")) turn.uncertain = true;
          } else if (row.type === "response_item" && ["function_call_output", "custom_tool_call_output"].includes(subtype)) {
            const [command, name, called_at, caller] = calls.get(payload.call_id) ?? ["", "", null];
            calls.delete(payload.call_id);
            if (/(?:^|[._])request_user_input$/u.test(name) && called_at !== null && stamp !== null) caller.pauses.push([called_at, stamp]);
            const evidence = pair_literal_commands(command, payload.output).map(([item, output]) => [item.cmd, output, item.workdir || meta.cwd]);
            const nested_exec = /(?:^|[._])exec$/u.test(name) || String(command).includes("tools.exec_command");
            const fallback = nested_exec ? [] : [[command, payload.output, meta.cwd]];
            for (const [code, output, workdir] of evidence.length ? evidence : fallback) {
              const cwd = command_cwd(workdir, meta.cwd);
              const [scoped, branch, targets, switched] = command_evidence(code, output, repository, cwd);
              session.scoped ||= scoped;
              turn.scoped ||= scoped;
              mark_paths(turn, command_directories(code, cwd), repository, scoped);
              for (const target of targets) turn.targets.add(target);
              turn.switched ||= switched;
              if (branch) turn.observations.push([stamp || turn.start || lower, branch]);
            }
          }
          if (message) {
            const [kind, id, metrics] = message;
            if (!turn.messages.has(kind)) turn.messages.set(kind, []);
            turn.messages.get(kind).push([id, stamp, metrics]);
          }
        } catch (error) {
          if (!(error instanceof SyntaxError || error instanceof TypeError || error instanceof RangeError)) throw error;
          invalid_items += 1;
        }
      });
      for (const [, name, calledAt, caller] of calls.values()) {
        if (/(?:^|[._])request_user_input$/u.test(name) && calledAt !== null) caller.pauses.push([calledAt, Infinity]);
      }
      if (first || invalid_meta) diagnostics.jsonl_errors += 1;
      if (session?.scoped) diagnostics.invalid_items += invalid_items;
    } catch (error) {
      if (error instanceof SessionReadError) throw error;
      if (!(error instanceof SyntaxError || error instanceof TypeError || ["ENOENT", "EACCES", "EISDIR", "ENOTDIR"].includes(error?.code))) throw error;
      diagnostics.jsonl_errors += 1;
    }
  }
}
