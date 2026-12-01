// SQLite gives $2 the first binding slot when it occurs before $1. Its ?2 syntax
// selects the second argument regardless of occurrence order.
const tokens =
  /'(?:''|[^'])*'|"(?:""|[^"])*"|`(?:``|[^`])*`|\[[^\]]*\]|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|[a-zA-Z_\u0080-\uFFFF][\w$\u0080-\uFFFF]*|\$[\w$\u0080-\uFFFF]+|\?\d*/g;

export function sqlitePlaceholders(sql: string): string {
  if (!sql.includes("$")) return sql;
  let numbered = false;
  let anonymous = false;

  const native = sql.replace(tokens, (token) => {
    if (token === "?") anonymous = true;

    if (!token.startsWith("$")) return token;

    if (!/^\$[1-9]\d*$/.test(token)) throw new TypeError("Expected a numeric SQLite parameter");
    numbered = true;

    return "?" + token.slice(1);
  });

  if (numbered && anonymous) throw new TypeError("Cannot mix $n and anonymous SQLite parameters");

  return native;
}
