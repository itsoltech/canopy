import { Code, ConnectError, type Client } from "@connectrpc/connect";
import { isEntityId, splitId } from "@canopy/domain/computers";
import type { ui } from "@canopy/contracts";
import type { File } from "expo-file-system";
import { toast } from "../../ui/toast-store";

interface Intent {
  requestId: string;
  draftId: string;
  url: string;
  workspaces: string[];
  expires: number;
  threadId: string;
}

const validPr = /^https:\/\/github\.com\/[a-z\d-]+\/[a-z\d_.-]+\/pull\/[1-9]\d*$/i;

function decode(line: string): Intent[] {
  const [expires, requestId, draftId, url, threadId, ...workspaces] = line.split(" ");

  if (
    !requestId ||
    !draftId ||
    !url ||
    threadId === undefined ||
    !isEntityId(requestId) ||
    !isEntityId(draftId) ||
    !validPr.test(url) ||
    (threadId && !isEntityId(threadId)) ||
    !workspaces.length ||
    !workspaces.every(isEntityId) ||
    !(Number(expires) > Date.now())
  )
    return [];

  return [{ requestId, draftId, url, threadId, workspaces, expires: Number(expires) }];
}

function stillNamed(request: ui.CreateThreadRequest, url: string) {
  const wanted = url.toLowerCase();

  if (request.initialMentions.some((m) => m.issue?.pullRequest && m.path.toLowerCase() === wanted)) return true;

  return request.initialMessage
    .match(/https?:\/\/\S+/gi)
    ?.some((s) => s.replace(/[).,;:!?>\]'"]+$/, "").toLowerCase() === wanted);
}

type Api = Client<typeof ui.GatewayService>;

async function link(api: Api, entry: Intent, signal: AbortSignal) {
  const { threadId, url } = entry;

  for (let attempt = 0; attempt < 2; attempt++) {
    const current = await api.listThreadPullRequests({ threadId }, { signal });

    if (
      current.links.some((l) => {
        const ref = l.summary?.ref;

        return ref && `https://github.com/${ref.repositoryName}/pull/${ref.number}`.toLowerCase() === url.toLowerCase();
      })
    )
      return;

    try {
      await api.linkThreadPullRequest({ threadId, url, expectedRevision: current.revision }, { signal });

      return;
    } catch (error) {
      if (attempt || ConnectError.from(error).code !== Code.Aborted) throw error;
    }
  }
}

/** One pairing's review drafts and confirmed creations. The draft's request ID survives delivery recovery. */
export class ReviewLinks {
  #entries: Intent[] = [];
  #running = new Set<Intent>();
  #controller = new AbortController();
  #writes = Promise.resolve();
  constructor(private readonly file: File) {}
  async restore() {
    try {
      this.#entries = (await this.file.text()).split("\n").flatMap(decode).slice(-20);
    } catch {
      this.#entries = [];
    }
  }
  keep(requestId: string, draftId: string, url: string, workspaces: string[]) {
    if (!validPr.test(url)) return;
    const entry = { requestId, draftId, url, workspaces, threadId: "", expires: Date.now() + 86_400_000 };
    this.#entries = [...this.#entries.filter((e) => !!e.threadId && e.expires > Date.now()), entry].slice(-20);
    this.#save();
  }
  complete(api: Api, request: ui.CreateThreadRequest, threadId: string) {
    const entry = this.#entries.find((e) => e.requestId === request.clientRequestId && e.draftId === request.draftId);

    if (!entry || !threadId || entry.threadId) return;

    if (
      entry.expires <= Date.now() ||
      !entry.workspaces.includes(request.workspaceId) ||
      splitId(request.workspaceId).node !== splitId(threadId).node ||
      !stillNamed(request, entry.url)
    ) {
      this.#remove(entry);

      return;
    }

    entry.threadId = threadId;
    this.#save();
    void this.#run(api, entry);
  }
  reconnect(api: Api) {
    for (const entry of this.#entries) if (entry.threadId && entry.expires > Date.now()) void this.#run(api, entry);
  }
  async close() {
    this.#controller.abort();
    await this.#writes;
  }
  async #run(api: Api, entry: Intent) {
    const { signal } = this.#controller;

    if (this.#running.has(entry) || signal.aborted) return;
    this.#running.add(entry);

    try {
      await link(api, entry, signal);

      if (!signal.aborted) this.#remove(entry);
    } catch {
      if (!signal.aborted) {
        this.#remove(entry);
        toast("Couldn’t link the pull request. Retry or link it from the thread.", {
          label: "Retry",
          run: () => this.#run(api, entry),
        });
      }
    } finally {
      this.#running.delete(entry);
    }
  }
  #remove(entry: Intent) {
    this.#entries = this.#entries.filter((e) => e !== entry);
    this.#save();
  }
  #save() {
    const text = this.#entries
      .map((e) => [e.expires, e.requestId, e.draftId, e.url, e.threadId, ...e.workspaces].join(" "))
      .join("\n");

    this.#writes = this.#writes
      .then(async () => {
        await this.file.write(text);
      })
      .catch(() => {
        if (!this.#controller.signal.aborted)
          toast("Couldn’t save the review link. Check Pull requests after starting the thread.");
      });
  }
}
