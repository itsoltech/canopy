import { basename } from "node:path";
import type { ShellOutput } from "./shell-process.ts";

// Quote one argument to eval, so even a partial command cannot consume the next request.
// zsh's "command" skips builtins. On sh it lets a syntax error in eval return a status.
const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

export function posixShell(shell: string, cwd?: string, tmpdir?: string) {
  const builtin = basename(shell).startsWith("zsh") ? "builtin" : "command";

  const enter = cwd === undefined ? "" : `${builtin} cd -P -- ${quote(cwd)} >/dev/null || exit 1\n`;
  const temp = tmpdir ? `${builtin} export TMPDIR=${quote(tmpdir)} || exit 1\n` : "";

  return {
    args: builtin === "builtin" ? ["-f", "-s"] : ["-s"],
    init: temp + enter,
    input(id: string, command: string, expectedCwd?: string) {
      const marker = `\\036${id}\\037`;

      // Keep ordinary asynchronous jobs inside this foreground call and its cancellation deadline.
      const status = "__canopy_" + id.replaceAll("-", "");

      const execute = [`${builtin} eval ${quote(command)} </dev/null 2>&1`, `${status}=$?`, `${builtin} wait`].join(
        "; ",
      );

      const pwd = "/bin/pwd -P";
      const check = expectedCwd === undefined ? undefined : directoryGuard(builtin, expectedCwd);

      return [
        `${builtin} printf '${marker}'`,
        check ? `if ${check}; then ${execute}; else ${status}=cwd-mismatch; fi` : execute,
        `${builtin} printf '${marker}%s\\n' "$${status}"`,
        `${builtin} unset ${status}`,
        pwd,
        `${builtin} printf '\\000'\n`,
      ].join("; ");
    },
  };
}

// A rename can leave the shell's logical directory pointing at a different directory.
// Check the current directory *before* refreshing PWD, then recheck it before evaluation.
// The sentinel preserves trailing newlines through POSIX command substitution.
function directoryGuard(builtin: string, cwd: string) {
  const expected = quote(cwd);
  const same = `${builtin} test . -ef ${expected}`;
  const physical = `${builtin} test "$(/bin/pwd -P && ${builtin} printf x)" = ${quote(cwd + "\nx")}`;
  const logical = `${builtin} test "\${PWD-}" = ${expected}`;
  const refresh = `${builtin} cd -P -- ${expected} >/dev/null && ${logical} && ${same} && ${physical}`;

  return `${physical} && ${same} && { ${logical} || { ${refresh}; }; }`;
}

// Read the gate before running any command. Save the control pipe, then give
// both managed code and native programs EOF. Console.SetIn alone misses native programs.
const powershellLoop = String.raw`
$__requests = [Console]::In
if ($__requests.ReadLine() -ne 'start') { exit 1 }
[Console]::SetIn([IO.TextReader]::Null)
Add-Type -Namespace Canopy -Name Input -ErrorAction Stop -MemberDefinition '
    [DllImport("kernel32.dll")] public static extern bool SetStdHandle(int id, IntPtr handle);'
if (![Canopy.Input]::SetStdHandle(-10, [IntPtr]::Zero)) { exit 1 }
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
while ($null -ne ($__line = $__requests.ReadLine())) {
    $__id, $__path, $__data = $__line -split ' ', 3
    $__mark = [string][char]30 + $__id + [char]31
    [Console]::Out.Write($__mark)
    [Console]::Error.Write($__mark)
    $global:LASTEXITCODE = 0
    $__ok = $true
    $__matched = $false
    try {
        $__expected = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($__path))
        if ($PWD.Provider.Name -eq 'FileSystem' -and
            [String]::Equals($PWD.ProviderPath, $__expected, [StringComparison]::OrdinalIgnoreCase) -and
            [IO.Directory]::Exists($__expected)) {
            $__matched = $true
            $__src = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($__data))
            . ([ScriptBlock]::Create($__src + [char]10 + '$__ok = $?')) | Out-Default
        }
    } catch {
        [Console]::Error.WriteLine($_.Exception.Message)
        $__ok = $false
    }
    $__code = if (!$__matched) { 'cwd-mismatch' } elseif ($__ok) { 0 } elseif ($LASTEXITCODE) { $LASTEXITCODE } else { 1 }
    $__cwd = if ($PWD.Provider.Name -eq 'FileSystem') { $PWD.ProviderPath }
    [Console]::Error.Write($__mark + [char]0)
    [Console]::Out.Write($__mark + $__code + [char]10 + $__cwd + [char]10 + [char]0)
}
`;

export function powerShell() {
  const encoded = Buffer.from(powershellLoop, "utf16le").toString("base64");

  return {
    args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-OutputFormat", "Text", "-EncodedCommand", encoded],
    init: "start\n",
    input: (id: string, command: string, expectedCwd = "") =>
      `${id} ${Buffer.from(expectedCwd).toString("base64")} ${Buffer.from(command).toString("base64")}\n`,
  };
}

/** Ignore startup noise. Keep only a possible split marker or the NUL-terminated status and path.
 * PowerShell marks both pipes, as stderr can still have unread data when stdout completes. */
export class CommandFrame {
  readonly #marker: Buffer;
  #state: "waiting" | "output" | "trailer" = "waiting";
  #carry = Buffer.alloc(0);
  trailer: string | undefined;

  constructor(
    id: string,
    readonly output: ShellOutput,
  ) {
    this.#marker = Buffer.from(`\x1e${id}\x1f`);
  }

  push(chunk: Buffer) {
    if (this.trailer !== undefined) return;
    let data = this.#carry.length ? Buffer.concat([this.#carry, chunk]) : chunk;
    this.#carry = Buffer.alloc(0);

    while (this.#state !== "trailer") {
      const at = data.indexOf(this.#marker);

      if (at < 0) {
        const last = data.lastIndexOf(0x1e);
        const split = last >= 0 && data.length - last < this.#marker.length ? last : data.length;

        if (this.#state === "output" && split) this.output.append(data.subarray(0, split));
        this.#carry = Buffer.from(data.subarray(split));

        return;
      }

      if (this.#state === "output") this.output.append(data.subarray(0, at));
      this.#state = this.#state === "waiting" ? "output" : "trailer";
      data = data.subarray(at + this.#marker.length);
    }

    const end = data.indexOf(0);

    if (end >= 0) this.trailer = data.toString("utf8", 0, end);
    else if (data.length < 128 * 1024) this.#carry = Buffer.from(data);
    else this.trailer = "";
  }
}
