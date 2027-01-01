import { createHash } from "node:crypto";
import { isIPv4, isIPv6 } from "node:net";
import { copySafePath } from "@canopy/domain/workspace-copy";
import { Client, type ClientChannel } from "ssh2";
import { GitReadError, uploadPack, type GitDownload } from "./git-wire.ts";

export type GitRemote = { url: string; branch: string; fingerprint: string };

const invalidUrl = () =>
  new GitReadError("The Git URL is invalid. Use git@host:group/repo.git or ssh://git@host:port/group/repo.git.");

function hostname(value: string) {
  if (value.startsWith("[") && value.endsWith("]") && isIPv6(value.slice(1, -1))) return value.slice(1, -1);

  if (/^[0-9.]+$/.test(value) && !isIPv4(value)) throw invalidUrl();

  if (value.length > 253 || !value.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)))
    throw invalidUrl();

  return value;
}

// Parse the original spelling. URL normalization would silently accept dot segments and escapes.
function target(url: string) {
  if (url.length > 2048) throw invalidUrl();
  const absolute = url.startsWith("ssh://");

  const match = absolute
    ? /^ssh:\/\/git@(\[[a-fA-F0-9:.]+\]|[\w.-]+)(?::([1-9]\d{0,4}))?\/(.+)\.git$/.exec(url)
    : /^git@(\[[a-fA-F0-9:.]+\]|[\w.-]+):(.+)\.git$/.exec(url);

  const host = match?.[1];
  const port = Number(absolute ? (match?.[2] ?? 22) : 22);
  const repository = match?.[absolute ? 3 : 2];

  if (!host || port > 65535 || !repository || !repository.includes("/") || repository.includes(".."))
    throw invalidUrl();

  if (!repository.split("/").every((part) => /^\w[\w.-]{0,254}$/.test(part) && !part.endsWith("."))) throw invalidUrl();

  return { host: hostname(host), port, path: (absolute ? "/" : "") + repository + ".git" };
}

export function validatePoolBranch(branch: string): void {
  if (
    !branch ||
    branch.length > 255 ||
    !copySafePath(branch) ||
    branch === "HEAD" ||
    branch.includes("..") ||
    !branch.split("/").every((part) => /^\w[\w.+-]*$/.test(part) && !part.endsWith(".lock"))
  )
    throw new GitReadError("The Git branch name is invalid. Enter a branch name like main or feature/update.");
}

function checkRemote({ url, branch, fingerprint }: GitRemote) {
  const address = target(url);
  validatePoolBranch(branch);

  // OpenSSH omits padding. A 32-byte digest leaves two unused bits in the last base64 character.
  if (!/^SHA256:[a-zA-Z0-9+/]{42}[AEIMQUYcgkosw048]$/.test(fingerprint))
    throw new GitReadError("The SSH fingerprint is invalid. Check the Git host’s SHA-256 fingerprint.");

  return address;
}

export function validateGitRemote(remote: GitRemote): void {
  checkRemote(remote);
}

type ReadRequest = { branch: string; fingerprint: string; privateKey: string; download: GitDownload | undefined };

async function connect(address: ReturnType<typeof target>, signal: AbortSignal, read?: ReadRequest) {
  const cancelled = () => new GitReadError("The Git request was cancelled. Try again.");

  if (signal.aborted) throw cancelled();
  const { host, port, path } = address;
  const client = new Client();
  const result = Promise.withResolvers<string>();
  const stop = new AbortController();
  const abort = () => result.reject(cancelled());

  const fail = () =>
    result.reject(new GitReadError("Git could not read the repository. Check the URL and deploy key."));

  const timeout = setTimeout(
    () => result.reject(new GitReadError("The Git request timed out. Check the connection and try again.")),
    read?.download ? 300_000 : 30_000,
  );

  let channel: ClientChannel | undefined;

  signal.addEventListener("abort", abort, { once: true });
  client.on("error", (error: Error & { level?: string }) => {
    if (error.level === "client-authentication") fail();
    else result.reject(new GitReadError("The SSH connection failed. Check the Git host, port and network access."));
  });
  client.on("close", () => {
    if (!channel) fail();
  });
  client.once("ready", () => {
    if (!read || stop.signal.aborted) return;
    client.exec(`git-upload-pack '${path}'`, (error, stream) => {
      if (error || stop.signal.aborted) return fail();
      channel = stream;
      stream.on("error", fail);
      stream.stderr.on("error", fail);
      let diagnostics = 0;
      stream.stderr.on("data", (chunk: Buffer) => {
        diagnostics += chunk.length;

        if (diagnostics > 1024 ** 2) fail();
      });
      stream.on("exit", (code) => {
        if (code !== 0) fail();
      });
      const closed = new Promise<void>((resolve) => stream.once("close", resolve));
      void uploadPack(stream, read.branch, read.download, stop.signal)
        .then(async (head) => {
          await closed;
          result.resolve(head);
        })
        .catch(result.reject);
    });
  });

  try {
    client.connect({
      host,
      port,
      username: "git",
      readyTimeout: 15_000,
      keepaliveInterval: 10_000,
      keepaliveCountMax: 3,
      ...(read && { privateKey: read.privateKey, authHandler: ["publickey"] }),
      hostVerifier: (raw: Buffer) => {
        const fingerprint = "SHA256:" + createHash("sha256").update(raw).digest("base64").replace(/=$/, "");

        // A probe always refuses the key, ending the handshake before SSH authentication.
        if (!read) result.resolve(fingerprint);
        else if (fingerprint !== read.fingerprint)
          result.reject(new GitReadError("The SSH host key changed. Verify the fingerprint with the Git host."));
        else return !stop.signal.aborted;

        return false;
      },
    });

    return await result.promise;
  } catch (error) {
    if (error instanceof GitReadError) throw error;
    throw new GitReadError("The Git request failed. Check the SSH connection and deploy key.");
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", abort);
    stop.abort();
    channel?.close();
    client.destroy();
  }
}

export async function probeGitHost(url: string, signal: AbortSignal): Promise<string> {
  return connect(target(url), signal);
}

export async function readGitRemote(
  remote: GitRemote,
  privateKey: string,
  signal: AbortSignal,
  download?: GitDownload,
): Promise<string> {
  return connect(checkRemote(remote), signal, {
    branch: remote.branch,
    fingerprint: remote.fingerprint,
    privateKey,
    download,
  });
}
