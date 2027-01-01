import * as Schema from "effect/Schema";

export type ReportDestination = { scope: string; threadId: string; workerId: string };

export type DraftReport = { id: string; file: File; text: string };

const uuid = Schema.String.check(Schema.isUUID());
export const isReportWindow = Schema.is(uuid);
const request = Schema.Struct({ id: uuid, action: Schema.Literal("request") });

const transfer = Schema.Struct({
  id: uuid,
  action: Schema.Literal("add"),
  receiver: uuid,
  text: Schema.String.check(Schema.isMaxLength(2048)),
  file: Schema.instanceOf(File),
});

const incoming = Schema.is(Schema.Union([request, transfer]));

const reply = Schema.is(
  Schema.Struct({
    id: uuid,
    action: Schema.Literals(["ready", "done"]),
    receiver: uuid,
    error: Schema.String,
  }),
);

const unavailable = "Could not reach the draft. Open this thread in the original window and try again.";
const busy = "The draft is unavailable. Finish editing in the thread and try again.";
const unconfirmed = "Canopy couldn’t confirm the change. Check the draft before trying again.";
const timeout = 5000;

// A tab keeps its address across thread switches. Neither a second tab nor a different gateway shares it.
let host = "";

export function reportHost(): string {
  return (host ||= crypto.randomUUID());
}

function channelFor(host: string, { scope, threadId, workerId }: ReportDestination) {
  if (!host || !scope || !threadId || !workerId || !globalThis.BroadcastChannel) return;

  try {
    return new BroadcastChannel(JSON.stringify(["canopy-preview", host, scope, threadId, workerId]));
  } catch {
    return;
  }
}

// Keep only operation IDs, so a lost confirmation can be retried without attaching a second image.
const completed = new Set<string>();

export function receiveWindowReports(
  destination: ReportDestination,
  ready: () => boolean,
  add: (report: DraftReport) => string | undefined,
) {
  const channel = channelFor(reportHost(), destination);

  if (!channel) return () => {};

  const receiver = crypto.randomUUID();
  const waiting = new Map<string, number>();
  const done = (id: string, error = "") => channel.postMessage({ action: "done", id, receiver, error });

  channel.onmessage = ({ data }: MessageEvent) => {
    if (!incoming(data)) return;

    if (data.action === "request") {
      if (completed.has(data.id)) return done(data.id);

      if (!ready()) return done(data.id, busy);

      for (const [id, expiry] of waiting) if (expiry < Date.now()) waiting.delete(id);
      waiting.set(data.id, Date.now() + timeout);
      channel.postMessage({ action: "ready", id: data.id, receiver, error: "" });

      return;
    }

    if (data.receiver !== receiver) return;
    const { id, file, text } = data;
    const expiry = waiting.get(id);
    waiting.delete(id);

    if (!expiry || expiry < Date.now() || completed.has(id)) return;

    if (file.type !== "image/png" || file.name !== "preview.png" || !file.size || !ready()) return done(id, busy);

    const error = add({ id, file, text });

    if (!error) {
      completed.add(id);

      if (completed.size > 100) completed.delete(completed.values().next().value ?? "");
    }

    done(id, error);
  };

  return () => channel.close();
}

/** Probe the original composer before handing over the flattened file. No storage or automatic retries. */
export async function sendWindowReport(
  host: string,
  destination: ReportDestination,
  report: DraftReport,
  signal: AbortSignal,
): Promise<string | undefined> {
  const channel = channelFor(host, destination);

  if (!channel) return "This window has no draft connection. Reopen Preview from the thread.";
  let receiver = "";

  try {
    return await new Promise<string | undefined>((resolve) => {
      const finish = (error?: string) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
        resolve(error);
      };

      const cancel = () => finish(receiver ? unconfirmed : unavailable);
      const timer = setTimeout(cancel, timeout);

      if (signal.aborted) return cancel();
      signal.addEventListener("abort", cancel, { once: true });
      channel.onmessage = ({ data }: MessageEvent) => {
        if (!reply(data) || data.id !== report.id || (receiver && receiver !== data.receiver)) return;

        if (data.action === "done") return finish(data.error || undefined);

        if (receiver || signal.aborted) return;
        receiver = data.receiver;

        try {
          channel.postMessage({ ...report, action: "add", receiver });
        } catch {
          finish(unavailable);
        }
      };

      channel.postMessage({ action: "request", id: report.id });
    });
  } finally {
    channel.close();
  }
}
