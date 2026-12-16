import { PRIVATE_FIELDS } from "./browser-private-policy.ts";
import { createHash } from "node:crypto";
import { z } from "zod";
import { abortable, requestDeadline } from "../agent-tools-mcp/protocol.ts";
import { targetFrames } from "./browser-capture.ts";
import { BrowserCdp } from "./browser-cdp.ts";
import { browserEndpoint, type BrowserCommand } from "./browser-session.ts";

const BLOCKED =
  "Canopy could not verify that private fields are clear. Finish or clear private forms in every tab, then try returning control again.";

// Only a boolean crosses CDP. Use an isolated world so page scripts cannot replace DOM accessors.
// Do not skip disabled, hidden or offscreen fields: automation could still read their contents.
const CLEAR = String.raw`(() => {
  try {
    if (!document.documentElement || document.readyState === "loading") return false;
${PRIVATE_FIELDS}
    return fieldsClear();
  } catch { return false; }
})()`;

const id = z.string().min(1);

const tabList = z.object({
  success: z.literal(true),
  data: z.object({
    tabs: z
      .array(z.object({ targetId: id, active: z.boolean() }))
      .min(1)
      .max(64),
  }),
});

const enabled = z.object({});
const targets = z.object({ targetInfos: z.array(z.object({ type: id, targetId: id })).max(512) });
const attachment = z.object({ sessionId: id });
const world = z.object({ executionContextId: z.number().int().positive() });
const clear = z.object({ result: z.object({ value: z.literal(true) }), exceptionDetails: z.never().optional() });

async function tabs(command: BrowserCommand, signal: AbortSignal) {
  const { tabs } = tabList.parse(await command(["tab", "list"], signal)).data;

  if (tabs.filter((tab) => tab.active).length !== 1 || new Set(tabs.map((tab) => tab.targetId)).size !== tabs.length)
    throw new Error(BLOCKED);

  return tabs;
}

async function inventory(cdp: BrowserCdp) {
  const { targetInfos } = targets.parse(await cdp.send("Target.getTargets"));
  const documents = targetInfos.filter((target) => target.type === "page" || target.type === "iframe");

  if (!documents.length || new Set(documents.map((entry) => entry.targetId)).size !== documents.length)
    throw new Error(BLOCKED);

  return documents.sort((a, b) => a.targetId.localeCompare(b.targetId));
}

async function inspectFrame(cdp: BrowserCdp, sessionId: string, frameId: string) {
  const { executionContextId } = world.parse(
    await cdp.sendTo(sessionId, "Page.createIsolatedWorld", {
      frameId,
      worldName: "canopy-private-fields",
    }),
  );

  clear.parse(
    await cdp.sendTo(sessionId, "Runtime.evaluate", {
      contextId: executionContextId,
      expression: CLEAR,
      returnByValue: true,
      silent: true,
      timeout: 1_000,
    }),
  );
}

const changes = new Set([
  "Target.targetCreated",
  "Target.targetDestroyed",
  "Target.detachedFromTarget",
  "Target.targetCrashed",
  "Page.frameAttached",
  "Page.frameNavigated",
  "Page.frameDetached",
  "Page.navigatedWithinDocument",
]);

interface CheckedRead {
  scope?: string | undefined;
  document: string;
  read(cdp: BrowserCdp, sessionId: string, frameId: string): Promise<string>;
  retain(cdp: BrowserCdp, scope: string, current: () => boolean): boolean;
}

async function checkBrowser(
  cdp: BrowserCdp,
  command: BrowserCommand,
  signal: AbortSignal,
  endpoint: string,
  view?: CheckedRead,
) {
  // Discovery announces existing targets before resolving. After that even a transient tab invalidates the check.
  enabled.parse(
    await cdp.send("Target.setDiscoverTargets", { discover: true, filter: [{ type: "page" }, { type: "iframe" }] }),
  );
  let changed = false;
  void cdp.closed.then(() => {
    changed = true;
  });
  cdp.onSessionEvent((method) => {
    if (changes.has(method)) changed = true;
  });
  const initial = await inventory(cdp);
  const initialTabs = await tabs(command, signal);
  // Chrome can also have pages outside the daemon’s current window. Inspect those as well.
  const pages = initial.filter((target) => target.type === "page");

  if (initialTabs.some((tab) => !pages.some((page) => tab.targetId === page.targetId))) throw new Error(BLOCKED);
  const remote = new Set(initial.filter((target) => target.type === "iframe").map((target) => target.targetId));

  // Attach directly to every out-of-process frame, including targets nested beneath other OOPIFs.
  const sessions = await Promise.all(
    initial.map(async ({ targetId }) => {
      const { sessionId } = attachment.parse(await cdp.send("Target.attachToTarget", { targetId, flatten: true }));
      enabled.parse(await cdp.sendTo(sessionId, "Page.enable"));
      const { ids, documents, url } = await targetFrames(cdp, sessionId, remote);

      if (ids[0] !== targetId || documents.some((doc) => doc.endsWith(":"))) throw new Error(BLOCKED);

      return { sessionId, ids, documents, url };
    }),
  );

  const frames = sessions.flatMap(({ sessionId, ids }) => ids.map((frameId) => ({ sessionId, frameId })));

  if (
    frames.length > 512 ||
    frames.some((frame) => !frame.frameId) ||
    new Set(frames.map((frame) => frame.frameId)).size !== frames.length
  )
    throw new Error(BLOCKED);
  const inspect = () => Promise.all(frames.map(({ sessionId, frameId }) => inspectFrame(cdp, sessionId, frameId)));
  await inspect();

  const active = initialTabs.find((tab) => tab.active);
  const target = sessions.find((session) => session.ids[0] === active?.targetId);

  if (!active || !target) throw new Error(BLOCKED);

  // Only an authorized action may replace the active document. Preserve the browser,
  // active tab, exact origin, other tabs and all their documents across that transition.
  const address = URL.parse(target.url ?? "");

  const scope =
    address && ["http:", "https:"].includes(address.protocol) && !address.username && !address.password
      ? createHash("sha256")
          .update(
            JSON.stringify([
              endpoint,
              initialTabs,
              active.targetId,
              address.origin,
              sessions
                .filter((session) => session !== target && pages.some((page) => page.targetId === session.ids[0]))
                .map((session) => [session.documents, session.url]),
            ]),
          )
          .digest("hex")
      : "";

  const document = createHash("sha256")
    .update(JSON.stringify([endpoint, initialTabs, sessions.map((session) => [session.documents, session.url])]))
    .digest("hex");

  if (view && (!scope || view.document !== document || (view.scope !== undefined && scope !== view.scope)))
    throw new Error(BLOCKED);
  // A read is released only after both passes agree on all documents and private fields.
  const text = await view?.read(cdp, target.sessionId, active.targetId);

  if (
    endpoint !== (await browserEndpoint(command, signal)) ||
    JSON.stringify(initialTabs) !== JSON.stringify(await tabs(command, signal))
  )
    throw new Error(BLOCKED);

  // The CLI round trips gave the page time to populate fields. Verify again against the same documents.
  await inspect();
  await Promise.all(
    sessions.map(async ({ sessionId, documents }) => {
      const current = await targetFrames(cdp, sessionId, remote);

      if (JSON.stringify(documents) !== JSON.stringify(current.documents)) throw new Error(BLOCKED);
    }),
  );

  if (JSON.stringify(initial) !== JSON.stringify(await inventory(cdp)) || changed) throw new Error(BLOCKED);

  return {
    document,
    text,
    scope,
    origin: address?.origin,
    matchesUrl: (url: string) => address?.href === url,
    targetId: active.targetId,
    // Chrome can expose an internal page and its chrome-untrusted frame beside the only web tab.
    single:
      initialTabs.length === 1 &&
      target.ids.length === 1 &&
      sessions.every((entry) => entry === target || /^chrome(?:-untrusted)?:\/\//.test(entry.url ?? "")),
    loader: target.documents[0],
    current: () => !changed,
  };
}

/** Called under the session queue at handback and around every restricted read or action. Fail closed without exposing page data. */
export async function assertPrivateFieldsClear(command: BrowserCommand, signal: AbortSignal, view?: CheckedRead) {
  const deadline = requestDeadline([signal], 8_000);
  let cdp: BrowserCdp | undefined;

  try {
    deadline.signal.throwIfAborted();
    const endpoint = await abortable(browserEndpoint(command, deadline.signal), deadline.signal);

    if (!endpoint) throw new Error(BLOCKED);
    cdp = await BrowserCdp.connect(endpoint, deadline.signal, 1024 * 1024);
    const result = await abortable(checkBrowser(cdp, command, deadline.signal, endpoint, view), deadline.signal);
    deadline.signal.throwIfAborted();

    if (view?.retain(cdp, result.scope, result.current)) cdp = undefined;

    return result;
  } catch {
    throw new Error(BLOCKED);
  } finally {
    cdp?.close();
    deadline.dispose();
  }
}
