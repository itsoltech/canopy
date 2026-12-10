import type { Database } from "bun:sqlite";

// Only a root opened by SAVEPOINT can commit on RELEASE. SQLite resolves duplicate
// names to the innermost matching level, and ROLLBACK TO preserves that level.
const manualRoots = new WeakMap<Database, string[]>();

const argumentTokens =
  /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:''|[^'])*'|"(?:""|[^"])*"|`(?:``|[^`])*`|\[[^\]]*\]|[\w$\u0080-\uFFFF]+|;/g;

function argumentsOf(sql: string) {
  const tokens: string[] = [];

  for (const [token] of sql.matchAll(argumentTokens)) {
    if (token === ";") break;

    if (!token.startsWith("--") && !token.startsWith("/*")) tokens.push(token);
  }

  return tokens;
}

function identifier(token: string) {
  const quote = token.charAt(0);
  let name = token;

  if (quote === "[") name = token.slice(1, -1);

  if (quote === '"' || quote === "'" || quote === "`") name = token.slice(1, -1).replaceAll(quote + quote, quote);

  // SQLite's identifier folding is ASCII only.
  return name.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

export function forgetManualSavepoints(db: Database) {
  manualRoots.delete(db);
}

export function manualSavepoint<A>(db: Database, command: string, sqlArgs: string, commit: () => A, run: () => A): A {
  const levels = db.inTransaction ? manualRoots.get(db) : undefined;

  if (!levels && (db.inTransaction || command !== "SAVEPOINT")) return run();

  const args = argumentsOf(sqlArgs);
  const target = identifier(args.at(-1) ?? "");

  if (command === "SAVEPOINT") {
    const result = run();

    if (levels) levels.push(target);
    else manualRoots.set(db, [target]);

    return result;
  }

  if (!levels) return run();
  const index = levels.lastIndexOf(target);

  const result = command === "RELEASE" && index === 0 ? commit() : run();

  if (index >= 0 && command === "RELEASE") levels.splice(index);

  if (index >= 0 && command === "ROLLBACK" && args.some((token) => token.toUpperCase() === "TO"))
    levels.splice(index + 1);

  return result;
}
