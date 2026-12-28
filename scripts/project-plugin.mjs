/**
 * 저장소에 내려받은 플러그인을 현재 프로세스에서만 활성화한다.
 * 설치는 로컬 마켓플레이스의 시작 동기화를 이용한다. 사용자 설정을
 * 기록하는 plugin/install과 plugin add는 호출하지 않는다.
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { gitEnvironment, resolveRepositoryIdentity } from "./lib/repositories.mjs";

const name = "blacktokki-agent-plugin";
const relative = ".agents/plugins/" + name + "/plugin";
const catalog = ".agents/plugins/marketplace.json";

function project() {
  const { root } = resolveRepositoryIdentity(process.cwd());
  const plugin = join(root, relative);
  if (realpathSync(resolve(import.meta.dirname, "..")) !== plugin) {
    throw new Error("현재 Git 작업 트리의 " + relative + "에서만 실행할 수 있습니다.");
  }
  if (existsSync(join(root, ".agents/skills", name))) {
    throw new Error("기존 스킬 설치 폴더를 .agents/skills 밖으로 옮긴 뒤 다시 실행하세요.");
  }
  for (const file of ["plugin.json", catalog, "hooks/hooks.json", "scripts/ensure-skills.mjs"]) {
    const path = join(plugin, file);
    if (!lstatSync(path).isFile() || realpathSync(path) !== path) throw new Error("설치 파일을 확인하세요. " + file);
  }
  const manifest = JSON.parse(readFileSync(join(plugin, "plugin.json"), "utf8"));
  const data = JSON.parse(readFileSync(join(plugin, catalog), "utf8"));
  const entry = data.plugins?.[0];
  if (manifest.name !== name || data.name !== "blacktokki-agents" || data.plugins?.length !== 1 ||
      entry.name !== name || entry.source?.source !== "local" || entry.source.path !== "./") {
    throw new Error("플러그인 매니페스트와 로컬 마켓플레이스가 일치하지 않습니다.");
  }
  return { root, plugin, version: manifest.version, entry: { ...entry, source: { source: "local", path: "./" + relative } } };
}

function readCatalog(file) {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile() || stat.nlink !== 1 || realpathSync(file) !== file) {
    throw new Error("마켓플레이스는 현재 작업 트리의 일반 파일이어야 합니다.");
  }
  return readFileSync(file, "utf8");
}

// 기존 목록은 임시 파일을 거쳐 교체한다. 확인한 뒤 다른 프로세스가 편집했다면 중단한다.
function replaceCatalog(file, before, after) {
  if (before === null) return writeFileSync(file, after, { flag: "wx", mode: 0o600 });
  const temp = file + "." + randomUUID();
  if (after !== null) writeFileSync(temp, after, { flag: "wx", mode: lstatSync(file).mode & 0o777 });
  try {
    if (readCatalog(file) !== before) throw new Error("작업 중 마켓플레이스가 변경되었습니다.");
    if (after === null) unlinkSync(file);
    else renameSync(temp, file);
  } finally {
    if (after !== null && existsSync(temp)) unlinkSync(temp);
  }
}

function register({ root, entry }, install) {
  const file = join(root, catalog);
  const before = readCatalog(file);
  // 같은 버전의 다른 작업 트리와 호스트 캐시를 공유하지 않도록 처음 한 번만 이름을 만든다.
  const data = before === null
    ? { name: "blacktokki-" + randomUUID(), plugins: [] } : JSON.parse(before);
  // 마켓플레이스 이름은 활성화 옵션의 단일 키로만 허용한다.
  if (typeof data?.name !== "string" || !/^[a-zA-Z0-9_-]+$/u.test(data.name) || !Array.isArray(data.plugins)) {
    throw new Error("저장소 마켓플레이스의 이름과 plugins 배열을 확인하세요.");
  }
  const items = data.plugins.filter((item) => item.name === name);
  const target = { market: data.name, id: name + "@" + data.name };
  if (items.length) {
    const item = items[0];
    if (items.length !== 1 || item.source?.source !== "local" || item.source.path !== entry.source.path ||
        item.policy?.installation === "NOT_AVAILABLE") {
      throw new Error("동일한 이름의 플러그인 경로나 설치 정책이 충돌합니다. 기존 항목을 유지했습니다.");
    }
    return target;
  }
  if (!install) throw new Error("먼저 --install로 이 저장소에 플러그인을 설치하세요.");
  data.plugins.push(entry);
  const after = JSON.stringify(data, null, 2) + "\n";
  replaceCatalog(file, before, after);
  return { ...target, rollback: () => replaceCatalog(file, after, before) };
}

function launch({ root, market, id }, install) {
  // 명령과 옵션은 고정한다. 작업 트리 경로와 사용자 입력은 셸에 넘기지 않는다.
  const args = ["--yes", "--ignore-scripts", "@openai/codex@0.180.0", "--no-daemon",
    "-c", "marketplaces." + market + ".source_type=local",
    "-c", "marketplaces." + market + ".source=./",
    "-c", "plugins." + id + ".enabled=true"];
  if (install) args.push("app-server");
  return spawn("npx", args, {
    cwd: root, env: gitEnvironment(), shell: process.platform === "win32",
    stdio: install ? ["pipe", "pipe", "inherit"] : "inherit",
  });
}

async function installPlugin(child, { root, plugin, version, id, market }) {
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const send = (message) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  let sequence = 0;
  async function request(method, params) {
    const number = ++sequence;
    send({ id: number, method, params });
    for (;;) {
      const { value, done } = await lines.next();
      if (done) throw new Error("설치 확인 전에 호스트가 종료되었습니다.");
      const response = JSON.parse(value);
      if (response.id !== number) continue;
      if (response.error) throw new Error(method + " 요청에 실패했습니다.");
      return response.result;
    }
  }
  const timer = setTimeout(() => {
    child.stdin.end();
    child.stdout.destroy();
    child.kill();
  }, 60_000);
  try {
    await request("initialize", { clientInfo: { name, version }, capabilities: { experimentalApi: true } });
    send({ method: "initialized", params: {} });
    // 첫 실행에서는 목록이 반환된 뒤에 로컬 캐시 복사가 끝날 수 있다.
    for (let attempt = 0; attempt < 40; attempt++) {
      const list = await request("plugin/list", { cwds: [root], marketplaceKinds: ["local"] });
      const local = list.marketplaces.find((item) => item.name === market && item.path === join(root, catalog));
      const item = local?.plugins.find((item) => item.id === id);
      if (!item || item.source?.path !== plugin || !item.enabled) {
        throw new Error("현재 저장소의 플러그인을 활성화할 수 없습니다. 마켓플레이스와 정책을 확인하세요.");
      }
      if (item.installed && item.localVersion === version) {
        const skills = await request("skills/list", { cwds: [root], forceReload: true });
        const hooks = await request("hooks/list", { cwds: [root] });
        const active = skills.data[0].skills.filter((s) => s.enabled && s.pluginId === id);
        const hook = hooks.data[0].hooks.find((h) => h.eventName === "sessionStart" && h.key.startsWith(id + ":"));
        if (active.length === 3 && hook) {
          return { id, version, installed: true, enabled: true, skills: active.length, sessionStart: hook.trustStatus };
        }
      }
      await delay(250);
    }
    throw new Error("플러그인 설치를 확인하지 못했습니다. 설치 명령을 다시 실행하세요.");
  } finally {
    clearTimeout(timer);
    child.stdin.end();
  }
}

try {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || args[0] !== "--install")) {
    throw new Error("사용법: node scripts/project-plugin.mjs [--install]");
  }
  await run(project(), args.length === 1);
} catch (error) {
  console.error(error instanceof SyntaxError ? "마켓플레이스와 매니페스트의 JSON 형식을 확인하세요." : error.message);
  process.exitCode = 1;
}

async function run(target, install) {
  const registration = register(target, install);
  try {
    const settings = { ...target, ...registration };
    const child = launch(settings, install);
    child.stdin?.on("error", () => child.kill());
    const exit = new Promise((done) => {
      child.on("error", () => done(1));
      child.on("close", (status) => done(status ?? 1));
    });
    const report = install ? await installPlugin(child, settings) : null;
    const status = await exit;
    if (install && status !== 0) throw new Error("호스트 설치 확인 실패");
    if (report) console.log(JSON.stringify(report));
    process.exitCode = status;
  } catch (error) {
    registration.rollback?.();
    throw error;
  }
}
