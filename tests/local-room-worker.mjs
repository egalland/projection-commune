import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after } from "node:test";
import { compileFunction } from "node:vm";
import ts from "typescript";

export function localRoomWorker({ fetch, bucket } = {}) {
  // Use the real schema, migrations, Drizzle queries and JSON round trips.
  const root = resolve(import.meta.dirname, "..");
  const sql = new DatabaseSync(":memory:");
  after(() => sql.close());
  for (const file of readdirSync(join(root, "drizzle")).filter(f => f.endsWith(".sql")).sort()) {
    sql.exec(readFileSync(join(root, "drizzle", file), "utf8"));
  }
  const DB = {
    prepare(query) {
      const stmt = sql.prepare(query);
      return {
        bind: (...params) => ({
          raw: () => stmt.all(...params).map(Object.values),
          run: () => {
            const results = stmt.all(...params);
            return { results, meta: { changes: sql.prepare("SELECT changes() n").get().n } };
          },
        }),
      };
    },
    batch: statements => statements.map(stmt => stmt.run()),
  };

  // Compile the worker's TS graph in memory with local bindings. No network or global mocks.
  const cache = new Map();
  function readModule(filename) {
    if (cache.has(filename)) return cache.get(filename);
    const exports = {};
    cache.set(filename, exports);
    const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    const load = spec => {
      if (spec === "cloudflare:workers") return { env: { DB, BUCKET: bucket } };
      if (spec === "@/db") return readModule(join(root, "db/index.ts"));
      if (spec.startsWith("@/")) return readModule(join(root, spec.slice(2) + ".ts"));
      if (spec.startsWith(".")) return readModule(resolve(dirname(filename), spec + ".ts"));
      return createRequire(filename)(spec);
    };
    compileFunction(outputText, ["exports", "require", "fetch"], { filename })(exports, load, fetch);
    return exports;
  }
  return { sql, load: filename => readModule(join(root, filename)) };
}
