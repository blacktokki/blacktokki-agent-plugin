/**
 * 실제 작업 트리의 외부 스킬을 준비한다. 일반 CLI는 JSON을 반환하고
 * 세션 훅은 다운로드하지 않고 첫 사용 절차만 안내한다.
 * @module ensure-skills
 */
import { fileURLToPath } from "node:url";
import { isAbsolute } from "node:path";
import { ensureProjectSkills, externalSkillNames, pendingProjectSkills } from "./lib/project-skills.mjs";

async function sessionStart() {
  let input = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) input += chunk;
  const event = JSON.parse(input);
  if (event.hook_event_name !== "SessionStart" || typeof event.cwd !== "string" || !isAbsolute(event.cwd)) return;
  let pending;
  try { pending = pendingProjectSkills(event.cwd); }
  catch { return; } // Git 밖의 세션
  const command = ["node", fileURLToPath(import.meta.url), event.cwd];
  const additionalContext = "blacktokki-agent-plugin 외부 스킬(" + externalSkillNames.join(", ") +
    ")을 직접 요청받거나 이 플러그인을 처음 사용할 때만 다음 인수 배열로 준비하세요. " +
    JSON.stringify(command) + " 다른 작업 트리가 대상이면 마지막 인수를 바꾸세요. " +
    "결과의 skills에서 요청한 이름의 path로 SKILL.md를 읽으세요." +
    (pending.length ? " 준비할 항목은 " + pending.join(", ") + "입니다." : "");
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext } }));
}

try {
  const [argument, ...extra] = process.argv.slice(2);
  if (!argument || extra.length) throw new Error("사용법: node scripts/ensure-skills.mjs REPOSITORY");
  if (argument === "--session-start") await sessionStart();
  else {
    const result = await ensureProjectSkills(argument);
    console.log(JSON.stringify(result, null, 2));
    if (result.errors.length) process.exitCode = 1;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
