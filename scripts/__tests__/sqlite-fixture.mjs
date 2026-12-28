import { execFileSync } from "node:child_process";
import { devNull } from "node:os";
import { resolve } from "node:path";

export const sqliteTestOptions = {
  skip: process.env.CI === "true" ? "CI runner에서는 SQLite CLI 의존 테스트를 제외한다" : false,
};

function literal(value) {
  if (value === null) return "NULL";
  if (typeof value === "string") return `CAST(X'${Buffer.from(value).toString("hex")}' AS TEXT)`;
  if (typeof value === "bigint") return String(value);
  // DatabaseSync binds JS numbers as doubles and bigint values as SQLite integers.
  if (typeof value === "number" && Number.isFinite(value)) return Number.isInteger(value) ? `${value}.0` : String(value);
  throw new TypeError("지원하지 않는 SQLite fixture 값입니다");
}

/** Create only temporary fixture databases through the same SQLite CLI as the reader. */
export class SqliteFixture {
  constructor(path) { this.path = resolve(path); this.statements = []; }
  exec(sql) { this.statements.push(sql); }
  prepare(sql) {
    return { run: (...values) => {
      let position = 0;
      const statement = sql.replace(/\?/gu, () => literal(values[position++]));
      if (position !== values.length) throw new TypeError("SQLite fixture 인자 수가 일치하지 않습니다");
      this.statements.push(statement);
    } };
  }
  close() {
    if (!this.statements.length) return;
    const input = this.statements.map((sql) => `${sql.trim().replace(/;+$/u, "")};`).join("\n");
    this.statements = [];
    execFileSync("sqlite3", ["-batch", "-bail", "-init", devNull, "--", this.path], { input, encoding: "utf8" });
  }
}
