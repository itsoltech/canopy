import { githubMentionTarget } from "@canopy/domain/mentions";
import { Schema } from "effect";
import { webDrafts } from "#lib/features/drafts/local.svelte.ts";
import type { SeedLink } from "#lib/features/threads/new-thread-seed.ts";
import { threadCreations } from "#lib/features/threads/thread-creation.svelte.ts";
import { HttpError } from "#lib/shared/http.ts";
import { toast } from "#lib/shared/ui/toast.svelte.ts";
import * as api from "./api.ts";

/** A creation that names no thread by then stops being followed on this page (ms); its link stays saved. */
const FOLLOW_MS = 10 * 60_000;

/** Saved links older than this are dropped (ms). */
const KEEP_MS = 24 * 60 * 60_000;

/** `version` tells a newer seed of the same pull request apart from the one a request was sent with. */
const Link = Schema.Struct({ url: Schema.String, workspaceIds: Schema.Array(Schema.String), version: Schema.Number });

const Request = Schema.Struct({
  requestId: Schema.String,
  at: Schema.Number,
  link: Link,
  /** Set once the creation named its thread: linking then needs no creation job, also after a reload. */
  threadId: Schema.optionalKey(Schema.String),
});

const Saved = Schema.Struct({ draft: Schema.optionalKey(Link), requests: Schema.Array(Request) });

type Saved = typeof Saved.Type;

type Request = typeof Request.Type;

/** Links belong to one gateway scope; every read and write names the scope it started in. */
const storageKey = (scope: string) => `canopy:pull-request-links:v1:${scope}`;

function read(scope: string): Saved {
  try {
    const saved = Schema.decodeUnknownSync(Saved)(JSON.parse(sessionStorage.getItem(storageKey(scope)) ?? "null"));

    return { ...saved, requests: saved.requests.filter((entry) => Date.now() - entry.at < KEEP_MS) };
  } catch {
    return { requests: [] };
  }
}

function write(scope: string, next: Saved) {
  try {
    sessionStorage.setItem(storageKey(scope), JSON.stringify(next));
  } catch {
    // Storage full or blocked: the link applies to this page only.
  }
}

/** Forgets a request's link and, once its thread exists (`sent`), the draft's link it was sent with. */
function dropRequest(scope: string, requestId: string, sent?: number) {
  const saved = read(scope);
  write(scope, {
    ...(saved.draft && saved.draft.version !== sent && { draft: saved.draft }),
    requests: saved.requests.filter((entry) => entry.requestId !== requestId),
  });
}

function saveThread(scope: string, requestId: string, threadId: string) {
  const saved = read(scope);
  write(scope, {
    ...saved,
    requests: saved.requests.map((entry) => (entry.requestId === requestId ? { ...entry, threadId } : entry)),
  });
}

/** Keeps a seeded pull request link with the new-thread draft until that draft is sent. */
export function keepDraftLink(link: SeedLink): void {
  const scope = webDrafts.scope;
  write(scope, { ...read(scope), draft: { url: link.url, workspaceIds: [...link.workspaceIds], version: Date.now() } });
}

/** The host and `owner/repo#number` of a pull request URL: another GitHub host is another pull request. */
function pullRequestKey(value: string): string | undefined {
  const url = URL.parse(value);
  const target = url && githubMentionTarget(url);

  return url && target?.pullRequest ? `${url.origin}/${target.repository}#${target.number}`.toLowerCase() : undefined;
}

/** Trailing punctuation a sentence puts after a URL. */
const TRAILING = /[).,;:!?>\]'"]+$/;

/** Whether a draft still names exactly this pull request: its mention, or its URL as a whole word of the text. */
function names(url: string, content: { text: string; mentions: readonly { path: string }[] }) {
  const wanted = pullRequestKey(url);

  if (!wanted) return false;
  const urls = content.text.match(/https?:\/\/\S+/g) ?? [];

  return [...content.mentions.map((entry) => entry.path), ...urls.map((value) => value.replace(TRAILING, ""))].some(
    (value) => pullRequestKey(value) === wanted,
  );
}

/**
 * Moves the draft's link to the creation request that sends it, when the sent draft still names the pull request and
 * goes to a workspace of its repository; otherwise the link is dropped. Then follows the request.
 */
export function sendDraftLink(
  requestId: string,
  content: { text: string; mentions: readonly { path: string }[] },
  workspaceId: string,
): void {
  const scope = webDrafts.scope;
  const saved = read(scope);
  const link = saved.draft;

  if (!link) return resumeLink(requestId);

  if (!names(link.url, content) || !link.workspaceIds.includes(workspaceId)) {
    write(scope, { requests: saved.requests });

    return;
  }

  // The draft keeps its link until the thread exists: a refused send can go again.
  const requests = saved.requests.filter((entry) => entry.requestId !== requestId);
  write(scope, { draft: link, requests: [...requests, { requestId, at: Date.now(), link }].slice(-20) });
  resumeLink(requestId);
}

function sameTarget(url: string, ref: { host: string; repositoryName: string; number: number } | undefined) {
  const linked = ref && pullRequestKey(`https://${ref.host || "github.com"}/${ref.repositoryName}/pull/${ref.number}`);

  return !!linked && pullRequestKey(url) === linked;
}

/** The gateway changed while linking: the link waits for its own scope to come back. */
class ScopeChanged extends Error {}

/**
 * Links the pull request unless the thread already has it; a revision race (409) reads the links once more. Each step
 * after a wait checks that the gateway scope is still the one the link was saved in.
 */
async function link(scope: string, threadId: string, url: string) {
  const check = () => {
    if (webDrafts.scope !== scope) throw new ScopeChanged();
  };

  for (let attempt = 0; ; attempt++) {
    check();
    const current = await api.pullRequests(threadId);
    check();

    if (current.links.some((entry) => sameTarget(url, entry.summary?.ref))) return;

    try {
      await api.link(threadId, url, current.revision);

      return;
    } catch (cause) {
      if (attempt > 0 || !(cause instanceof HttpError && cause.status === 409)) throw cause;
    }
  }
}

const followed = new Set<string>();

/** Links a request's thread, then forgets the request under the scope it was saved in. */
function settle(scope: string, entry: Request, threadId: string) {
  const key = `${scope}\n${entry.requestId}`;

  if (followed.has(key)) return;
  followed.add(key);
  saveThread(scope, entry.requestId, threadId);

  link(scope, threadId, entry.link.url)
    .then(
      () => dropRequest(scope, entry.requestId, entry.link.version),
      (cause: unknown) => {
        // Another gateway took over, also while a request was out: keep the link for when this one is back.
        if (cause instanceof ScopeChanged || webDrafts.scope !== scope) return;
        dropRequest(scope, entry.requestId, entry.link.version);
        toast("Couldn't link the pull request", {
          tone: "error",
          description: "The thread started. Link the pull request from its Pull requests panel.",
        });
      },
    )
    .finally(() => followed.delete(key));
}

/**
 * Follows a creation request with a saved link (after a send, or a reload of its page) and links the pull request
 * once the request names its thread. A refused or failed creation drops the request's link; the draft keeps its own.
 * A failed link leaves the thread as it is and says where to link the pull request by hand.
 */
export function resumeLink(requestId: string): void {
  const scope = webDrafts.scope;
  const entry = read(scope).requests.find((saved) => saved.requestId === requestId);
  const key = `${scope}\n${requestId}`;

  if (!entry || followed.has(key)) return;

  if (entry.threadId) return settle(scope, entry, entry.threadId);
  followed.add(key);
  const job = threadCreations.resume(requestId);
  let done = false;
  let stop: (() => void) | undefined;

  const finish = () => {
    done = true;
    clearTimeout(timer);
    followed.delete(key);
    queueMicrotask(() => stop?.());
  };

  const timer = setTimeout(finish, FOLLOW_MS);

  stop = $effect.root(() => {
    $effect(() => {
      const snapshot = job.snapshot;
      const threadId = snapshot?.threadId;

      if (done) return;

      if (webDrafts.scope !== scope) return finish();

      if (!threadId) {
        if (snapshot?.done || snapshot?.preparationRejected) {
          dropRequest(scope, requestId);
          finish();
        } else if (!job.current) finish();

        return;
      }

      finish();
      settle(scope, entry, threadId);
    });
  });
}

/** Resumes every saved link of the current gateway scope: at start, after a reload on any page. */
export function resumeSavedLinks(): void {
  for (const entry of read(webDrafts.scope).requests) resumeLink(entry.requestId);
}
