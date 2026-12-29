import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { extract_literal_commands, openReadonlySqlite, pair_literal_commands } from "../lib/worklog-lib.mjs";
import { SqliteFixture, sqliteTestOptions } from "./sqlite-fixture.mjs";

test("리터럴 문자와 Unicode 위치를 보존하고 동적·불완전 문자열은 거부한다", () => {
  const prefix = "/* 😀 */ ";
  const source = prefix + "tools.exec_command({cmd:'a\\x41\\u0042\\0\\v',workdir:'/repo'})";
  assert.deepEqual(extract_literal_commands(source), [{ position: [...prefix].length, cmd: "aAB\0\v", workdir: "/repo" }]);
  const quote = String.fromCharCode(96);
  assert.equal(extract_literal_commands("tools.exec_command({cmd:" + quote + "first\nsecond" + quote + "})")[0].cmd, "first\nsecond");
  assert.equal(extract_literal_commands("tools.exec_command({cmd:'\\0²'})")[0].cmd, "\0²");
  for (const invalid of [
    "tools.exec_command({cmd:'bad\\a'})",
    "tools.exec_command({cmd:'bad\\01'})",
    "tools.exec_command({cmd:\"bad\\x41\"})",
    "tools.exec_command({cmd:" + quote + "\\xF\n" + quote + "})",
    "tools.exec_command({cmd:" + quote + "\\0²" + quote + "})",
    "tools.exec_command({cmd:" + quote + "literal" + "$" + "{variable}" + quote + "})",
  ]) assert.deepEqual(extract_literal_commands(invalid), []);
});

test("문자열·주석·정규식의 가짜 호출과 여분의 실행기 헤더 줄은 명령으로 승격하지 않는다", () => {
  const fake = 'tools.exec_command({cmd:"fake"})', real = 'tools.exec_command({cmd:"real"})';
  assert.deepEqual(extract_literal_commands(JSON.stringify(fake)), []);
  assert.deepEqual(extract_literal_commands("// " + fake), []);
  assert.deepEqual(pair_literal_commands("\ufeff" + real, { output: "fixture" }), []);
  assert.deepEqual(extract_literal_commands("/* " + fake + " */ " + real).map(command => command.cmd), ["real"]);
  assert.deepEqual(extract_literal_commands("const pattern=/tools.exec_command({cmd:'fake'})/; " + real).map(command => command.cmd), ["real"]);
  const batch = "const rs=await Promise.all([" + real + "," + real + "]);rs.forEach((r,i)=>text({i,...r}))";
  const header = { type: "text", text: "Script completed\nWall time 0.1 seconds\nOutput:\n\n" };
  assert.deepEqual(pair_literal_commands(batch, [header, { i: 0, output: "a" }, { i: 1, output: "b" }]), []);
});

test("명령 결과는 검증된 단일 호출 또는 변경되지 않은 인덱스 배치에만 연결한다", () => {
  const calls = "tools.exec_command({cmd:\"first\",workdir:\"/repo\"}),tools.exec_command({cmd:\"second\",workdir:\"/repo\"})";
  const source = (kind = "all", emit = "rs.forEach((r,i)=>text({i,...r}))", between = ";") => ((((((("const rs=await Promise." + kind) + "([") + calls) + "])") + between) + emit) + ";");
  const results = [{"i": 1, "output": "second", "exit_code": 0}, {"i": 0, "output": "first", "exit_code": 0}];
  const pair = (src, out = results) => pair_literal_commands(src, out);
  assert.deepEqual((pair(source())).map((x) => ((x)[0])["cmd"]), ["first", "second"]);
  assert.deepEqual((pair(source())).map((x) => ((x)[1])["output"]), ["first", "second"]);
  assert.deepEqual((pair(source("allSettled"), [{"i": 0, "status": "fulfilled", "value": {"output": "a"}}, {"i": 1, "status": "fulfilled", "value": {"output": "b"}}])).length, 2);
  assert.deepEqual((pair(source("all", "rs.forEach((item,ordinal)=>text({i:ordinal,...item}))"))).length, 2);
  assert.deepEqual((pair(source("all", "rs.forEach((r,index)=>text({index,...r}))"), [{"index": 0, "output": "a"}, {"index": 1, "output": "b"}])).length, 2);
  assert.deepEqual((pair(source("all", "rs.forEach((r,i)=>{text({i,...r});})"))).length, 2);
  assert.deepEqual((pair(source("all", "rs.forEach((r,i)=>{return text({i,...r})})"))).length, 2);
  assert.deepEqual((pair(source("all", "rs.forEach((r,i)=>text({i,...r}))", "\n"))).length, 2);
  assert.deepEqual((pair(source().replaceAll("second\",workdir:\"/repo\"})]", "second\",workdir:\"/repo\"}),]"))).length, 2);
  assert.equal((pair("tools.exec_command({cmd:\"first\"});tools.exec_command({cmd:\"second\"});")).length, 0);
  assert.equal((pair(source("all", "rs.forEach((r,i)=>text({i:i+1,...r}))"))).length, 0);
  assert.equal((pair(source("all", "rs.forEach((r,i)=>text({i:1,...r}))"))).length, 0);
  assert.equal((pair(source("all", "rs.forEach((r,i)=>text({i:other,...r}))"))).length, 0);
  assert.equal((pair(source("all", "rs.forEach((r,i)=>{i=1;text({i,...r})})"))).length, 0);
  assert.equal((pair(source("all", "rs.forEach((r,i)=>{r=other;text({i,...r})})"))).length, 0);
  assert.equal((pair(source("all", "rs.forEach((r,i)=>text({i,...other}))"))).length, 0);
  assert.equal((pair(source("all", "rs.forEach((r,i)=>text({i,...r}))", ";rs.reverse();"))).length, 0);
  assert.equal((pair(source("all", "rs.forEach((r,i)=>text({i,...r}))", ";rs.sort();"))).length, 0);
  assert.equal((pair(source().replaceAll("const rs", "let rs"))).length, 0);
  assert.equal((pair(source().replaceAll("const rs", "const other"))).length, 0);
  assert.equal((pair(source().replaceAll("Promise.all", "Promise.race"))).length, 0);
  assert.equal((pair((("if(false){" + source()) + "}"))).length, 0);
  assert.equal((pair((("function never(){" + source()) + "}"))).length, 0);
  assert.equal((pair((("const fake=" + JSON.stringify(source())) + ";"))).length, 0);
  assert.equal((pair((source() + source().replaceAll("const rs", "const other").replaceAll("rs.forEach", "other.forEach")))).length, 0);
  assert.equal((pair(source().replaceAll((("([" + calls) + "])"), (("([" + calls) + ",otherPromise])")))).length, 0);
  assert.equal((pair(source(), [{"i": 1, "output": "a"}, {"i": 2, "output": "b"}])).length, 0);
  assert.equal((pair(source(), [{"index": 0, "output": "a"}, {"index": 1, "output": "b"}])).length, 0);
  assert.equal((pair(source(), [{"i": 0, "output": "a"}, {"i": 0, "output": "b"}])).length, 0);
  assert.equal((pair(source(), [{"i": 0, "branch": "a"}, {"i": 1, "branch": "b"}])).length, 0);
  assert.equal((pair(source(), [{"i": false, "output": "a"}, {"i": true, "output": "b"}])).length, 0);
  const one = "tools.exec_command({cmd:\"git status\\ngit branch --show-current\",workdir:\"/repo\"})";
  assert.deepEqual((pair(one, {"output": "main"})).length, 1);
  assert.deepEqual((((pair(one, {"output": "main"}))[0])[0])["cmd"], "git status\ngit branch --show-current");
  assert.equal((pair((one + ";tools.exec_command(dynamic)"), {"output": "main"})).length, 0);
  const unwrap = "rs.forEach((r,i)=>text({i,...(r.status === \"fulfilled\" ? r.value : {error:String(r.reason)})}))";
  assert.deepEqual((pair(source("allSettled", unwrap))).length, 2);
  assert.deepEqual((pair(source("allSettled", unwrap.replaceAll("r,i", "value,ordinal").replaceAll("i,...", "i:ordinal,...").replaceAll("r.", "value.")))).length, 2);
  assert.equal((pair(source("all", unwrap))).length, 0);
  assert.equal((pair(source("allSettled", unwrap.replaceAll("r.value", "other.value")))).length, 0);
  assert.equal((pair(source("allSettled", unwrap.replaceAll("fulfilled", "rejected")))).length, 0);
  assert.equal((pair(source("allSettled", unwrap.replaceAll("r.reason", "other.reason")))).length, 0);
  assert.equal((pair(source("allSettled", unwrap.replaceAll("i,...", "i:i+1,...")))).length, 0);
  assert.equal((pair(source("allSettled", unwrap.replaceAll("r.value", "r.value.reverse()")))).length, 0);
});

test("단일 호출과 인덱스 순회는 실행이 확인되는 직접 출력만 허용한다", () => {
  const call = "tools.exec_command({cmd:\"git branch --show-current\",workdir:\"/repo\"})";
  const output = {"output": "feature/example\n", "exit_code": 0};
  const single = (source) => pair_literal_commands(source, output);
  assert.deepEqual((single(call)).length, 1);
  assert.deepEqual((single(("await " + call))).length, 1);
  assert.deepEqual((single((("text(await " + call) + ")"))).length, 1);
  assert.deepEqual((single((("const result=await " + call) + ";text(result)"))).length, 1);
  assert.equal((single((("if(false){await " + call) + "}"))).length, 0);
  assert.equal((single((("function never(){return " + call) + "}"))).length, 0);
  assert.equal((single((("const fake=" + JSON.stringify(("await " + call))) + ";"))).length, 0);
  assert.equal((single((("await " + call) + ";text({output:\"fabricated\"})"))).length, 0);
  assert.equal((single((("const result=await " + call) + ";text(other)"))).length, 0);
  assert.equal((single((("let result=await " + call) + ";result=other;text(result)"))).length, 0);
  const calls = "tools.exec_command({cmd:\"first\",workdir:\"/repo\"}),tools.exec_command({cmd:\"second\",workdir:\"/repo\"})";
  const prefix = (("const rs=await Promise.all([" + calls) + "]);");
  const results = [{"i": 1, "output": "second", "exit_code": 0}, {"i": 0, "output": "first", "exit_code": 0}];
  const batch = (emit) => pair_literal_commands((prefix + emit), results);
  const loop = "for(let i=0;i<rs.length;i++)text({i,...rs[i]})";
  assert.deepEqual((batch(loop)).length, 2);
  assert.deepEqual((batch("rs.forEach((r,i)=>text({i,result:r}))")).length, 2);
  assert.equal((batch(loop.replaceAll("i<rs.length", "i<=rs.length"))).length, 0);
  assert.equal((batch(loop.replaceAll("{i,...", "{i:i+1,..."))).length, 0);
  assert.equal((batch(loop.replaceAll("...rs[i]", "...rs[1]"))).length, 0);
  assert.equal((batch(("rs.reverse();" + loop))).length, 0);
  assert.equal((batch("rs.forEach((r,i)=>text({i,result:other}))")).length, 0);
  assert.equal((pair_literal_commands(((("if(false){" + prefix) + loop) + "}"), results)).length, 0);
});

test("순차 출력과 거절된 배치 결과는 구조와 개수가 확정될 때만 연결한다", () => {
  const one = "tools.exec_command({cmd:\"first\",workdir:\"/repo\"})";
  const two = "tools.exec_command({cmd:\"second\",workdir:\"/repo\"})";
  const outputs = [{"output": "first", "exit_code": 0}, {"output": "second", "exit_code": 0}];
  const blocks = (outputs).map((value) => ({"type": "text", "text": JSON.stringify(value)}));
  const pair = (source, output) => pair_literal_commands(source, output);
  assert.deepEqual((pair((("const r=await " + one) + ";text(r.output)"), (outputs)[0])).length, 1);
  assert.deepEqual((pair((("const r=await " + one) + ";text(JSON.stringify(r))"), (outputs)[0])).length, 1);
  const sequential = (((("const r=await " + one) + ";text(r);text(await ") + two) + ")");
  assert.deepEqual((pair(sequential, blocks)).map(([command, _]) => (command)["cmd"]), ["first", "second"]);
  assert.deepEqual((pair(sequential, blocks)).map(([_, value]) => (value)["output"]), ["first", "second"]);
  assert.deepEqual((pair(sequential, JSON.stringify(outputs))).length, 2);
  assert.equal((pair(sequential, (blocks).slice(undefined, 1))).length, 0);
  assert.equal((pair(sequential, [{"type": "text", "text": "not JSON"}, (blocks)[1]])).length, 0);
  assert.equal((pair(sequential.replaceAll("text(r);", "text(r.reverse());"), blocks)).length, 0);
  assert.equal((pair((sequential + ";text({output:\"fabricated\"})"), blocks)).length, 0);
  assert.equal((pair((("if(false){" + sequential) + "}"), blocks)).length, 0);
  assert.deepEqual((pair(sequential, {"content": blocks})).length, 2);
  assert.equal((pair((("const r=await " + one) + ";text(r.stderr)"), (outputs)[0])).length, 0);
  const prefix = (((("const rs=await Promise.all([" + one) + ",") + two) + "]);");
  assert.deepEqual((pair((prefix + "rs.forEach(text)"), blocks)).length, 2);
  assert.equal((pair((prefix + "rs.reverse();rs.forEach(text)"), blocks)).length, 0);
  assert.equal((pair((prefix + "rs.forEach(text)"), (blocks).slice(undefined, 1))).length, 0);
  const settled = (prefix.replaceAll("Promise.all", "Promise.allSettled") + "rs.forEach((r,i)=>text({i,...r}))");
  const rejected = [{"i": 0, "status": "rejected", "reason": "fixture"}, {"i": 1, "status": "fulfilled", "value": (outputs)[1]}];
  assert.deepEqual((pair(settled, rejected)).map(([command, _]) => (command)["cmd"]), ["second"]);
  const nested = (prefix.replaceAll("Promise.all", "Promise.allSettled") + "rs.forEach((r,i)=>text({i,result:r}))");
  assert.deepEqual((pair(nested, [{"i": 0, "result": {"status": "rejected", "reason": "fixture"}}, {"i": 1, "result": (outputs)[1]}])).map(([command, _]) => (command)["cmd"]), ["second"]);
  assert.equal((pair(settled, [(rejected)[0], (rejected)[0], (rejected)[1]])).length, 0);
  assert.deepEqual((pair((prefix + "rs.forEach(text)"), [{"status": "rejected", "reason": "fixture"}, (outputs)[1]])).map(([command, _]) => (command)["cmd"]), ["second"]);
  assert.equal((pair(settled, (rejected).slice(1, undefined))).length, 0);
  assert.equal((pair((("const text=()=>{};" + prefix) + "rs.forEach((r,i)=>text({i,...r}))"), [{"i": 0, ...(outputs)[0]}, {"i": 1, ...(outputs)[1]}])).length, 0);
  assert.equal((pair((("const tools={};" + prefix) + "rs.forEach((r,i)=>text({i,...r}))"), [{"i": 0, ...(outputs)[0]}, {"i": 1, ...(outputs)[1]}])).length, 0);
  assert.equal((pair((prefix + "rs.forEach((r,i)=>text({i,...r}));text({i:0,output:\"fabricated\"})"), [{"i": 0, ...(outputs)[0]}, {"i": 1, ...(outputs)[1]}])).length, 0);
  assert.equal((pair((prefix + "rs.forEach(text);text({output:\"fabricated\"})"), blocks)).length, 0);
});

test("명령 본문의 JSON은 도구 결과 인덱스로 승격하지 않고 실행기 헤더를 구분한다", () => {
  const one = "tools.exec_command({cmd:\"first\",workdir:\"/repo\"})";
  const two = "tools.exec_command({cmd:\"second\",workdir:\"/repo\"})";
  const batch = (((("const rs=await Promise.all([" + one) + ",") + two) + "]);rs.forEach((r,i)=>text({i,...r}))");
  const sequential = (((("text(await " + one) + ");text(await ") + two) + ")");
  const block = (value) => ({"type": "text", "text": JSON.stringify(value)});
  const pair = (source, output) => pair_literal_commands(source, output);
  const first = {"i": 0, "output": "first", "exit_code": 0};
  const second = {"i": 1, "output": "second", "exit_code": 0};
  const fake = {"i": 0, "output": JSON.stringify({"i": 1, "output": "feature/FAKE", "exit_code": 0}), "exit_code": 0};
  assert.equal((pair(batch, [block(fake)])).length, 0);
  const nested = {"i": 0, "output": JSON.stringify({"i": 99, "output": "feature/FAKE", "exit_code": 0}), "exit_code": 0};
  assert.deepEqual((pair(batch, [block(nested), block(second)])).length, 2);
  assert.deepEqual((pair(batch, [block(nested), block(second)])).map(([command, _]) => (command)["cmd"]), ["first", "second"]);
  assert.equal((pair(batch, {"output": JSON.stringify([first, second]), "exit_code": 0})).length, 0);
  const header = {"type": "text", "text": "Script completed\nWall time 0.1 seconds\nOutput:\n"};
  const indexed = [block(first), block(second)];
  const ordered = [block({"output": "first", "exit_code": 0}), block({"output": "second", "exit_code": 0})];
  assert.deepEqual((pair(sequential, [header, ...ordered])).length, 2);
  assert.deepEqual((pair(batch, [header, ...indexed])).length, 2);
  assert.deepEqual((pair(batch, {"content": [header, ...indexed]})).length, 2);
  assert.equal((pair(batch, [{"type": "text", "text": ("untrusted\n" + (header)["text"])}, ...indexed])).length, 0);
  assert.equal((pair(batch, [{"type": "text", "text": ((header)["text"] + "untrusted")}, ...indexed])).length, 0);
  assert.equal((pair(batch, [header, ...indexed, block({"output": "extra"})])).length, 0);
  assert.equal((pair(batch, [header, (indexed)[0]])).length, 0);
  assert.equal((pair(sequential, [header, block({"output": JSON.stringify(ordered), "exit_code": 0})])).length, 0);
  assert.equal((pair(batch, [header, header, ...indexed])).length, 0);
  assert.equal((pair(batch, [header, {"type": "text", "text": "not JSON"}, (indexed)[1]])).length, 0);
  assert.equal((pair(batch, {"result": indexed})).length, 0);
  assert.deepEqual((pair(batch, indexed)).length, 2);
});

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "worklog-sqlite-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, process.platform === "win32" ? "source ' #.sqlite" : "source ' ?.sqlite");
  const writer = new SqliteFixture(path);
  writer.exec("CREATE TABLE records(value, integer_value, real_value)");
  writer.prepare("INSERT INTO records VALUES(?,?,?)").run("fixture", 5000n, 5000);
  writer.close();
  return { root, path };
}

test("SQLite CLI는 같은 읽기 전용 연결을 재사용하고 값·자료형을 보존한다", sqliteTestOptions, async (t) => {
  const f = await fixture(t), before = await readFile(f.path), names = await readdir(f.root);
  const database = await openReadonlySqlite(f.path);
  try {
    await database.exec("PRAGMA cache_size=321");
    const [settings, rows, empty] = await Promise.all([
      database.query("PRAGMA cache_size"),
      database.query("SELECT value,typeof(integer_value) AS integer_type,typeof(real_value) AS real_type FROM records WHERE value=?", ["fixture"]),
      database.query("SELECT * FROM records WHERE value=?", ["absent"]),
    ]);
    assert.deepEqual(settings, [{ cache_size: 321 }]);
    assert.deepEqual(rows, [{ value: "fixture", integer_type: "integer", real_type: "real" }]);
    assert.deepEqual(empty, []);
    assert.deepEqual(await database.query("PRAGMA query_only"), [{ query_only: 1 }]);
  } finally { await database.close(); }
  assert.deepEqual(await readFile(f.path), before);
  assert.deepEqual(await readdir(f.root), names);
});

test("SQLite 조회 값의 따옴표·줄바꿈·CLI 명령은 실행되지 않고 문자로 조회한다", sqliteTestOptions, async (t) => {
  const f = await fixture(t), marker = join(f.root, "must-not-exist");
  const value = `quote'\n.system touch ${marker}\n\0한글`;
  const writer = new SqliteFixture(f.path);
  writer.prepare("INSERT INTO records VALUES(?,?,?)").run(value, 0n, 0);
  writer.close();
  const database = await openReadonlySqlite(f.path);
  try {
    assert.deepEqual(await database.query("SELECT hex(value) AS value_hex FROM records WHERE value=?", [value]), [{ value_hex: Buffer.from(value).toString("hex").toUpperCase() }]);
  } finally { await database.close(); }
  assert.ok(!(await readdir(f.root)).includes("must-not-exist"));
});

test("쓰기와 손상·누락 DB 오류는 원문 경로·SQL·stderr를 노출하지 않는다", sqliteTestOptions, async (t) => {
  const f = await fixture(t), before = await readFile(f.path);
  const database = await openReadonlySqlite(f.path);
  const expected = (error) => error.code === "ERR_SQLITE_READ" && error.message === "SQLite 세션 자료를 읽을 수 없습니다";
  await assert.rejects(database.query("DELETE FROM records"), expected);
  await database.close();
  assert.deepEqual(await readFile(f.path), before);
  await assert.rejects(openReadonlySqlite(join(f.root, "missing.sqlite")), expected);
  const corrupt = join(f.root, "corrupt.sqlite");
  await writeFile(corrupt, "not an SQLite database");
  const broken = await openReadonlySqlite(corrupt);
  try { await assert.rejects(broken.query("SELECT * FROM records"), expected); }
  finally { await broken.close(); }
});

test("안전 정수 범위를 넘는 SQLite 값은 반올림하여 집계하지 않는다", sqliteTestOptions, async (t) => {
  const f = await fixture(t), database = await openReadonlySqlite(f.path);
  try {
    await assert.rejects(database.query("SELECT 9007199254740993 AS ordinal"), (error) => error.code === "ERR_SQLITE_READ");
  } finally { await database.close(); }
});
