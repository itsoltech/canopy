import { copySafePath, copySecret } from "@canopy/domain/workspace-copy";
import { tokenSpans } from "../import/secret-matcher.ts";
import { copyError } from "./safety.ts";

const SOURCE = /\.(?:[cm]?[jt]sx?|svelte|vue|py|rb|php|go|rs|java|swift|kt|cs|c|cpp|h|md|mdx)$/i;
const TEST = /(?:^|\/)(?:tests?|__tests__|fixtures?)(?:\/|$)|\.(?:test|spec)\./i;
const EXAMPLE = /(?:^|\/)\.env\.(?:example|sample|template)$/i;

export function sensitivePath(path: string) {
  return (
    copySecret(path) ||
    /(?:^|\/)(?:\.git-credentials|\.gitconfig|\.gnupg|\.config|\.envrc|\.authinfo)(?:\/|$)|\.(?:kdbx|p8|gpg|tfstate)$/i.test(
      path,
    )
  );
}

/** For tracked source, names such as keys/index.ts or secret-matcher.ts can describe code.
 * Apply the regular denylist to every other component, including .ssh, .env and key extensions. */
export function committedSecretPath(path: string) {
  if (EXAMPLE.test(path)) return sensitivePath(path.replace(/\.env\.[^.]+$/i, "example"));

  if (!SOURCE.test(path)) return sensitivePath(path);

  return sensitivePath(
    path
      .split("/")
      .map((part) => (/^(?:keys$|secrets?|credentials)/i.test(part) ? "source" : part))
      .join("/"),
  );
}

export function checkPath(path: string) {
  if (
    !copySafePath(path) ||
    /[\ufffd\p{Cf}]/u.test(path) ||
    /(?:^|\/)(?:\.git|git~\d+)(?:\/|$)/i.test(path) ||
    sensitive(path)
  )
    throw copyError("The project contains an unsupported file or branch name.");
}

// The import matcher deliberately also masks test canaries and slug-like strings with a token prefix.
// Allow these synthetic forms only in committed test sources. Local edits always use the stricter matcher.
function testMarker(value: string) {
  return (
    (value.match(/canary/gi)?.length ?? 0) >= 3 ||
    /^sk-(?:[a-z0-9]+-){4,}[a-z0-9]+$/.test(value) ||
    /^xox[bp]-[a-z]+-[a-z]+$/.test(value)
  );
}

function token(text: string, test: boolean) {
  for (const [run] of text.matchAll(/[\w-]{10,}(?:\.[\w-]{10,})*/gu)) {
    if (run.length < 20) continue;

    for (const [start, end] of tokenSpans(run)) if (!test || !testMarker(run.slice(start, end))) return true;
  }

  return false;
}

/** Commit metadata, local edits and untracked files never receive source-code exceptions. */
export function sensitive(text: string) {
  return (
    /-----(?:BEGIN|END) [A-Z ]{0,40}PRIVATE KEY-----|:\/\/[^\s/"'<>@]+@/u.test(text) ||
    /(?:password|passwd|secret|token|api[_-]?key|authorization)["']?\s*[:=]\s*(?:["'][^"'\s]|(?:bearer\s+)?[\w+./=-]{8,})/iu.test(
      text,
    ) ||
    /^\s*(?:export\s+)?[\w-]*(?:PASSWORD|PASSWD|SECRET|TOKEN|API[_-]?KEY|AUTHORIZATION)\s*=\s*\S/mu.test(text) ||
    token(text, false)
  );
}

export function committedSecret(path: string, text: string) {
  const source = SOURCE.test(path);
  const test = source && TEST.test(path);

  if (
    EXAMPLE.test(path) &&
    /^[ \t]*(?:export[ \t]+)?[\w-]*(?:PASSWORD|PASSWD|SECRET|TOKEN|KEY|AUTHORIZATION|BEARER)[ \t]*=[ \t]*[^\s#]/imu.test(
      text,
    )
  )
    return true;

  // A test may construct a PEM envelope from a freshly generated key. Refuse actual key material.
  if (
    /-----(?:BEGIN|END) [A-Z ]{0,40}PRIVATE KEY-----/u.test(text) &&
    (!test || /-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----(?:\s|\\[rn])*[A-Za-z0-9+/=]{32,}/u.test(text))
  )
    return true;

  for (const [, password] of text.matchAll(/:\/\/[^\s/"'<>@:]*:([^\s/"'<>@]+)@/gu)) {
    if (!password || password.startsWith("${") || (test && password.includes("${"))) continue;

    if (
      (test || path.endsWith(".md")) &&
      password.length <= 20 &&
      !/\d/.test(password) &&
      /pass|secret|token|test|fixture|canary|cred|priv|user|demo|^.{1,3}$/i.test(password)
    )
      continue;

    if (source && /^(?:token|password)$/.test(password)) continue;

    return true;
  }

  if (
    !source &&
    /^(?:[ \t]*|[ \t]*- )(?:export[ \t]+)?[\w-]*(?:password|passwd|token|api[_-]?key|secret|authorization)[ \t]*[:=][ \t]*[a-zA-Z_0-9+/=-]{6,}/imu.test(
      text,
    )
  )
    return true;

  if (
    !source &&
    !TEST.test(path) &&
    /\b(?:password|passwd|secret|token|api[_-]?key|(?:access|refresh|auth)[_-]?token|authorization)["']?[ \t]*[:=][ \t]*["'][\w+./=-]+["']/iu.test(
      text,
    )
  )
    return true;

  for (const [, value] of text.matchAll(
    /(?:password|passwd|secret|token|api[_-]?key|authorization)["']?\s*[:=]\s*["'](?:bearer\s+)?([\w+./=-]{12,})["']/giu,
  )) {
    if (!value || (test && /canary/i.test(value))) continue;

    if (!source || (/[A-Z]/.test(value) && /[a-z]/.test(value) && /\d/.test(value))) return true;
  }

  return token(text, test);
}
