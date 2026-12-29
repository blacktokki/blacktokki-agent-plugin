/**
 * 작업 트리 또는 세션 작업공간의 외부 스킬을 준비하고 결과를 JSON으로 반환한다.
 * @module ensure-skills
 */
import { ensureProjectSkills } from "./lib/project-skills.mjs";

try {
  const [argument, flag, workspace, ...extra] = process.argv.slice(2);
  if (!argument || argument.startsWith("--") || extra.length ||
      (flag !== undefined && (flag !== "--workspace" || !workspace))) {
    throw new Error("사용법: node scripts/ensure-skills.mjs REPOSITORY [--workspace WORKSPACE]");
  }
  const result = await ensureProjectSkills(argument, workspace);
  console.log(JSON.stringify(result, null, 2));
  if (result.errors.length) process.exitCode = 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
