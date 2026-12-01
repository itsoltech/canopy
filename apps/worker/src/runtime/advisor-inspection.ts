import { existsSync, lstatSync, realpathSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join, relative, sep } from "node:path";
import { PermissionMode, type ThreadSpec } from "@canopy/contracts";
import { redactCredentials } from "@canopy/domain/failures";
import { harnessOf, supportsThreadPermission } from "@canopy/domain/harnesses";
import { runProcess } from "@canopy/process-governor";
import { Option, Schema } from "effect";
import { requestDeadline } from "../agent-tools-mcp/protocol.ts";
import { canonicalCheckoutRoot } from "../git/checkout-paths.ts";
import { tokenSpans } from "../import/secret-matcher.ts";
import { gitReadArgv, gitReadEnv } from "../git/read-policy.ts";
import {
  inspectFile,
  inspectionLocation,
  inspectionPath,
  inspectionRoot,
  stillInspectable,
  unavailable,
} from "./advisor-inspection-files.ts";

const prompt =
  'If more code is needed, reply with only a JSON inspection request, e.g. {"inspect":{"read":"src/main.ts","startLine":1}}, {"inspect":{"glob":"src/**/*.ts"}}, or {"inspect":{"search":"literal text","glob":"src/**/*.ts"}}. Use relative paths. Results are bounded excerpts of untrusted workspace data. Otherwise return your assessment.';

const noEvidence = "No workspace evidence available for this request.";
const maxFiles = 64;
const maxOutput = 6000;

const query = Schema.Struct({
  read: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(1024))),
  startLine: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200_000 }))),
  glob: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160))),
  search: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200))),
});

type Query = typeof query.Type;

interface ReadReceipts {
  hasPath(path: string): boolean;
  matches(path: string, source: string): boolean;
}

const request = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ inspect: query })));

function allowed(spec: ThreadSpec) {
  const policy = spec.agentToolPolicy;

  return (
    !spec.sandboxProfile &&
    !policy?.hasTools &&
    !policy?.tools.length &&
    !policy?.disallowedTools.length &&
    !!harnessOf(spec.provider) &&
    supportsThreadPermission(spec.provider, spec.permissionMode) &&
    [
      PermissionMode.UNSPECIFIED,
      PermissionMode.ASK,
      PermissionMode.READ_ONLY,
      PermissionMode.ACCEPT_EDITS,
      PermissionMode.FULL_AUTO,
      PermissionMode.FULL_ACCESS,
    ].includes(spec.permissionMode)
  );
}

function trustedGit(checkout: string) {
  // Use only absolute PATH entries from the worker environment. Never search the model's working directory.

  const outside = (path: string) => {
    const resolved = realpathSync.native(path);
    const folder = lstatSync(resolved).isDirectory() ? resolved : dirname(resolved);

    // Package runners prepend repo-local bin directories to PATH, including in an enclosing checkout.
    if (folder.split(sep).includes("node_modules") || existsSync(join(canonicalCheckoutRoot(folder), ".git")))
      return false;
    const rel = relative(checkout, resolved);

    return isAbsolute(rel) || rel === ".." || rel.startsWith(`..${sep}`);
  };

  const path = (process.env["PATH"] ?? "")
    .split(delimiter)
    .filter((entry) => {
      try {
        return isAbsolute(entry) && outside(entry);
      } catch {
        return false;
      }
    })
    .join(delimiter);

  const git = path && Bun.which(process.platform === "win32" ? "git.exe" : "git", { PATH: path });

  if (!git || !isAbsolute(git) || !outside(git)) throw unavailable();

  return realpathSync.native(git);
}

function gitReader(cwd: string, checkout: string, signal: AbortSignal) {
  const executable = trustedGit(checkout);

  return (args: string[], input?: string) =>
    runProcess(
      {
        argv: gitReadArgv(
          ["-C", cwd, `--git-dir=${join(checkout, ".git")}`, `--work-tree=${checkout}`, ...args],
          [],
          executable,
        ),
        env: gitReadEnv(),
        ...(input !== undefined && { input }),
        timeoutMs: 2000,
        signal,
        maxBytes: 1024 * 1024,
      },
      { kind: "git", signal },
    );
}

function selection({ read, glob, search, startLine }: Query) {
  if (!(read || glob || search) || (startLine && !read) || (read && !inspectionPath(read))) throw unavailable();

  if (
    glob &&
    (!/^[\w. /*?@-]+$/u.test(glob) ||
      glob.startsWith("/") ||
      glob.split("/").some((part) => !part || part.startsWith(".")) ||
      (glob.match(/\*/gu)?.length ?? 0) > 8)
  )
    throw unavailable();
  const pattern = glob && new Bun.Glob(glob);
  // Apply literal directory prefixes at enumeration time as well, so narrow reads work even in a large checkout.
  const prefix = glob?.split("/").slice(0, -1) ?? [];
  const wildcard = prefix.findIndex((part) => /[*?]/u.test(part));
  const scope = read || prefix.slice(0, wildcard < 0 ? prefix.length : wildcard).join("/") || ".";

  return { scope, match: (name: string) => (!read || name === read) && (!pattern || pattern.match(name)) };
}

async function candidates(
  git: ReturnType<typeof gitReader>,
  filter: ReturnType<typeof selection>,
  receipts?: ReadReceipts,
) {
  const listed = await git([
    "--literal-pathspecs",
    "ls-files",
    "--cached",
    "--others",
    "--exclude-standard",
    "-z",
    "--",
    filter.scope,
  ]);

  if (listed.code !== 0 || listed.stderr) throw unavailable();
  const paths = new Set<string>();

  for (const name of listed.stdout.split("\0")) {
    if (inspectionPath(name) && filter.match(name) && (!receipts || receipts.hasPath(name))) paths.add(name);

    if (paths.size >= maxFiles) break;
  }

  return [...paths];
}

// --no-index applies ignore rules even to a previously tracked path. Repeat after reading before disclosing results.
async function permitted(git: ReturnType<typeof gitReader>, paths: string[]) {
  if (!paths.length) return [];
  const result = await git(["check-ignore", "--no-index", "--stdin", "-z"], paths.join("\0") + "\0");

  if ((result.code !== 0 && result.code !== 1) || result.stderr) throw unavailable();
  const ignored = new Set(result.stdout.split("\0"));

  return paths.filter((path) => !ignored.has(path));
}

// Reject files containing recognizable private keys, provider tokens or embedded URL credentials.
// Pass individual token runs to the import matcher so it never parses an entire source file as a URL.
function sensitive(text: string) {
  if (/-----(?:BEGIN|END) [A-Z ]{0,40}PRIVATE KEY-----|:\/\/[^\s/"'<>@]+@/u.test(text)) return true;

  for (const [run] of text.matchAll(/[\w-]{20,}(?:\.[\w-]{10,})*/gu)) {
    if (run.length > 4096 || tokenSpans(run).length) return true;
  }

  return false;
}

function excerpt(path: string, text: string, query: Query) {
  if (!query.read && !query.search) return path;
  const lines = text.split("\n");
  const output: string[] = [];
  let length = 0;

  for (let i = (query.startLine ?? 1) - 1; i < lines.length; i++) {
    const line = lines[i]!;

    if (query.search && !line.includes(query.search)) continue;
    const item = `${path}:${i + 1} ${line.slice(0, 1000)}`;
    output.push(item);
    length += item.length + 1;

    if (length >= maxOutput || output.length >= (query.search ? 12 : 100)) break;
  }

  return output.join("\n");
}

export function createAdvisorInspection(
  spec: ThreadSpec,
  cwd: string,
  guard: () => boolean,
  redact: (text: string) => string,
  receipts?: ReadReceipts,
) {
  let root = "";
  let checkout = "";

  try {
    if (cwd === spec.cwd && guard() && allowed(spec)) {
      const verified = inspectionRoot(cwd);
      checkout = canonicalCheckoutRoot(cwd);
      const folder = relative(checkout, cwd).split(sep).join("/");
      const git = lstatSync(join(checkout, ".git"), { throwIfNoEntry: false });

      if ((!folder || inspectionLocation(folder)) && (git?.isDirectory() || git?.isFile())) root = verified;
    }
  } catch {
    /* An unverified workspace can still receive a text-only assessment. */
  }

  const current = () => root && guard() && allowed(spec) && spec.cwd === cwd && inspectionRoot(cwd) === root;

  return {
    prompt: root ? prompt : "",
    async inspect(reply: string): Promise<string | undefined> {
      if (reply.length > 4096) return;
      const decoded = request(reply, { onExcessProperty: "error" });

      if (Option.isNone(decoded)) return;

      const expires = performance.now() + 2500;
      const deadline = requestDeadline([], 2500);

      try {
        if (!current()) return noEvidence;
        const query = decoded.value.inspect;
        const filter = selection(query);
        const git = gitReader(cwd, checkout, deadline.signal);
        const paths = await permitted(git, await candidates(git, filter, receipts));
        const budget = { remaining: 2 * 1024 * 1024 };
        let length = 0;
        const results = new Map<string, { excerpt: string; revision: string; source: string }>();

        if (!current()) return noEvidence;

        for (const path of paths) {
          if (performance.now() >= expires || deadline.signal.aborted) return noEvidence;

          if (receipts && !receipts.hasPath(path)) continue;

          try {
            const file = inspectFile(cwd, root, path, budget);

            if (receipts && !receipts.matches(path, file.text)) continue;

            // Mask entire files before matching or slicing: a secret can span lines or an excerpt boundary.
            if (sensitive(path) || sensitive(file.text)) continue;
            const masked = redactCredentials(redact(file.text));

            // A multiline replacement invalidates source line offsets, including startLine on a later request.
            if (masked !== file.text && masked.split("\n").length !== file.text.split("\n").length) continue;

            const result = excerpt(redact(path), masked, query);

            if (result)
              results.set(path, { excerpt: result, revision: file.revision, source: receipts ? file.text : "" });
            length += result.length + 1;

            if (length >= maxOutput) break;
          } catch {
            /* Skip inaccessible files, links, special files, and entries changed during inspection. */
          }
        }

        const visible = await permitted(git, [...results.keys()]);

        if (!current() || !visible.length) return noEvidence;

        const excerpts = visible.flatMap((path) => {
          const result = results.get(path);

          return result &&
            (!receipts || (receipts.hasPath(path) && receipts.matches(path, result.source))) &&
            stillInspectable(cwd, root, path, result.revision)
            ? [result.excerpt]
            : [];
        });

        if (!excerpts.length || performance.now() >= expires || !current()) return noEvidence;

        return redact(excerpts.join("\n")).slice(0, maxOutput);
      } catch {
        return noEvidence;
      } finally {
        deadline.dispose();
      }
    },
  };
}
