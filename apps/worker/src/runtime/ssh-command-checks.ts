const unsafeRoots = new Set([".", "..", "~", "$HOME", "${HOME}", "$PWD", "${PWD}"]);

function broadTarget(arg: string) {
  if (["/", "/*", "*", ".*"].includes(arg)) return true;

  return unsafeRoots.has(arg.replace(/\/+(?:\.?\*)?$/u, ""));
}

// A backstop for common mistakes, not a parser for arbitrary shell programs. Check the directory on every run.
export function broadRemoval(command: string) {
  for (const statement of statements(command)) {
    const words = statement
      .trim()
      .split(/\s+/)
      .map((word) => word.replaceAll(/["']/g, ""));

    const start = words.findIndex((word) => /^(?:\/(?:usr\/)?bin\/)?rm$/.test(word));

    if (start < 0 || !words.slice(0, start).every((word) => ["sudo", "command", "env"].includes(word))) continue;
    const args = words.slice(start + 1);

    if (args.some((arg) => arg === "--recursive" || /^-[a-zA-Z]*[rR]/.test(arg)) && args.some(broadTarget)) return true;
  }

  return false;
}

// Split ordinary command lists while leaving quoted directory names intact.
// A complex shell script can change directories internally. This is only a mistake guard.
function statements(command: string) {
  const values: string[] = [];
  let start = 0;
  let quote = "";

  for (let i = 0; i < command.length; i++) {
    const char = command[i]!;

    if (char === "\\" && quote !== "'") {
      i++;
    } else if (char === quote) quote = "";
    else if (!quote) {
      if (char === '"' || char === "'") quote = char;
      else if (";&|\n".includes(char)) {
        values.push(command.slice(start, i).trim());
        start = i + 1;
      }
    }
  }

  values.push(command.slice(start).trim());

  return values.filter(Boolean);
}

export function combinedNavigation(command: string) {
  const parts = statements(command);

  return parts.slice(0, -1).some((part) => /^(?:(?:builtin|command)\s+)?cd(?:\s|$)/.test(part));
}
