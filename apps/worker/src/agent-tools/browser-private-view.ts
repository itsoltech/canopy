import { z } from "zod";
import type { AutomationCall } from "../agent-tools-mcp/session-policy.ts";
import { abortable, requestDeadline } from "../agent-tools-mcp/protocol.ts";
import { assertPrivateFieldsClear } from "./browser-private-fields.ts";
import { PRIVATE_VIEW } from "./browser-private-script.ts";
import { browserText } from "./browser-dialogs.ts";
import type { BrowserCdp } from "./browser-cdp.ts";
import type { PrivateBrowserInput } from "./browser-private-input.ts";
import type { BrowserCommand } from "./browser-session.ts";

export const PRIVATE_BROWSER =
  "Use agent_browser_snapshot for filtered text and current controls. Use the latest @e reference to click, fill, select, check or uncheck. The owner handles private steps and payments.";

const STALE =
  "That control is unavailable. Take a fresh snapshot. If the step needs private data, hand the browser back to the owner.";

const REVIEW =
  "Canopy could not verify the page after the action. Do not retry the action. Ask the owner to check the browser and return control again.";

const world = z.object({ executionContextId: z.number().int().positive() });
const handle = z.object({ result: z.object({ objectId: z.string().min(1) }), exceptionDetails: z.never().optional() });
const ref = z.string().regex(/^@e[0-9]{1,10}$/);

const observation = z.object({
  text: z.string().max(32768),
  controls: z
    .array(
      z.object({
        ref,
        kind: z.enum(["link", "button", "checkbox", "textbox", "select"]),
        label: z.string().max(180),
        options: z.array(z.string().max(100)).max(50),
      }),
    )
    .max(128),
});

const read = z.object({ result: z.object({ value: observation }), exceptionDetails: z.never().optional() });
const applied = z.object({ result: z.object({ value: z.boolean() }), exceptionDetails: z.never().optional() });
const common = { session: z.string().optional(), observe: z.boolean().optional(), selector: ref };

const select = z.strictObject({
  ...common,
  values: z.array(z.string().min(1).max(100)).length(1),
  by: z.literal("label").optional(),
});

const fill = z.strictObject({ ...common, text: z.string().min(1).max(2048) });
const click = z.strictObject(common);

const snapshot = z.strictObject({
  session: z.string().optional(),
  interactive: z.boolean().optional(),
  compact: z.boolean().optional(),
  depth: z.number().int().optional(),
  full: z.boolean().optional(),
  delta: z.literal(false).optional(),
  includeUrls: z.literal(false).optional(),
});

export function isPrivateSnapshot(call: AutomationCall) {
  return call.name === "agent_browser_snapshot" && snapshot.safeParse(call.arguments).success;
}

function action(call: AutomationCall) {
  switch (call.name) {
    case "agent_browser_click":
    case "agent_browser_check":
    case "agent_browser_uncheck": {
      const args = click.parse(call.arguments);

      return { ref: args.selector, verb: call.name.slice("agent_browser_".length), value: "" };
    }

    case "agent_browser_fill": {
      const args = fill.parse(call.arguments);

      return { ref: args.selector, verb: "fill", value: args.text };
    }

    case "agent_browser_select": {
      const args = select.parse(call.arguments);

      return { ref: args.selector, verb: "select", value: args.values[0] ?? "" };
    }

    default:
      return undefined;
  }
}

interface Handle {
  sessionId: string;
  objectId: string;
  refs: Set<string>;
}

export interface PrivateControls extends Handle {
  cdp: BrowserCdp;
  scope: string;
  current(): boolean;
  close(): void;
}

// Keep the actual elements in Chrome. Only a fixed function on this isolated object
// can use a reference. Never resolve a reference against a different DOM or tab.
async function observe(command: BrowserCommand, input: PrivateBrowserInput, signal: AbortSignal) {
  input.discardControls();
  let active: Handle | undefined;

  const { text } = await assertPrivateFieldsClear(command, signal, {
    document: input.document,
    scope: input.vault?.scope ?? input.profile?.scope,
    async read(cdp, sessionId, frameId) {
      const { executionContextId } = world.parse(
        await cdp.sendTo(sessionId, "Page.createIsolatedWorld", {
          frameId,
          worldName: input.worldName,
        }),
      );

      const {
        result: { objectId },
      } = handle.parse(
        await cdp.sendTo(sessionId, "Runtime.evaluate", {
          contextId: executionContextId,
          expression: PRIVATE_VIEW,
          silent: true,
          timeout: 1000,
        }),
      );

      const {
        result: { value },
      } = read.parse(
        await cdp.sendTo(sessionId, "Runtime.callFunctionOn", {
          objectId,
          functionDeclaration: "function(){return this.observation}",
          returnByValue: true,
          silent: true,
          timeout: 1000,
        }),
      );

      const refs = new Set<string>();
      active = { sessionId, objectId, refs };
      const lines = [input.redact(value.text)];

      // Mask across adjacent labels too, including a code echoed in several buttons.
      const labels = value.controls.map(({ label, options }) => [label, ...options].join(" | "));
      const masked = input.redact(labels.join("\n")).split("\n");

      for (const [index, control] of value.controls.entries()) {
        const description = labels[index];

        if (!description || masked[index] !== description || /[\r\n]/.test(description)) continue;
        refs.add(control.ref);
        lines.push(control.ref + " " + control.kind + " " + JSON.stringify(description));
      }

      return lines.join("\n");
    },
    retain(cdp, scope, current) {
      if (input.closed || !active?.refs.size) return false;
      const timer = setTimeout(() => cdp.close(), 60_000);
      timer.unref();

      const close = () => {
        clearTimeout(timer);
        cdp.close();
      };

      input.controls = { ...active, scope, current, cdp, close };
      void cdp.closed.then(() => {
        clearTimeout(timer);

        if (input.controls?.cdp === cdp) input.controls = undefined;
      });

      return true;
    },
  });

  return browserText(text || "No visible text outside controls.");
}

async function settle(command: BrowserCommand, signal: AbortSignal) {
  // A click can commit a document while the checks are running. Retry only
  // the read-only verification and never the user-visible operation.
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();

    try {
      return await assertPrivateFieldsClear(command, signal);
    } catch (error) {
      if (attempt >= 2) throw error;
      await Bun.sleep(100);
    }
  }
}

async function perform(
  command: BrowserCommand,
  input: PrivateBrowserInput,
  operation: NonNullable<ReturnType<typeof action>>,
  signal: AbortSignal,
  live?: () => boolean,
) {
  const controls = input.controls;

  if (!controls || !controls.refs.has(operation.ref)) return browserText(STALE, true);
  input.controls = undefined;
  const deadline = requestDeadline([signal], 12_000);
  let dispatched = false;

  try {
    const before = await assertPrivateFieldsClear(command, deadline.signal);

    if (!controls.current() || before.document !== input.document || before.scope !== controls.scope)
      return browserText(STALE, true);
    deadline.signal.throwIfAborted();

    if (live && !live()) return browserText("The browser authorization ended. Check the current turn.", true);

    // A worker restart after dispatch must never make an uncertain operation recoverable.
    const settled = input.suspendRecovery?.();
    dispatched = true;

    const response = await abortable(
      controls.cdp.sendTo(controls.sessionId, "Runtime.callFunctionOn", {
        objectId: controls.objectId,
        functionDeclaration: "function(ref,verb,value){return this.act(ref,verb,value)}",
        arguments: [{ value: operation.ref }, { value: operation.verb }, { value: operation.value }],
        returnByValue: true,
        silent: true,
        timeout: 1500,
      }),
      deadline.signal,
    );

    if (live && !live()) throw new Error();

    if (!applied.parse(response).result.value) {
      settled?.();

      return browserText(STALE, true);
    }

    const after = await settle(command, deadline.signal);

    if (!after.scope || after.scope !== controls.scope || (live && !live())) throw new Error();
    input.document = after.document;
    settled?.();

    return browserText("Action sent. Take a fresh snapshot to check the result and get current controls.");
  } catch {
    // When the result is uncertain, only a new explicit handback can authorize a page.
    if (dispatched) input.document = "";

    return browserText(dispatched ? REVIEW : STALE, true);
  } finally {
    controls.close();
    deadline.dispose();
  }
}

export async function privateBrowserCall(
  command: BrowserCommand,
  input: PrivateBrowserInput,
  call: AutomationCall,
  signal: AbortSignal,
  live?: () => boolean,
) {
  try {
    if (!input.document) return browserText(REVIEW, true);

    if (isPrivateSnapshot(call)) return await observe(command, input, signal);
    const operation = action(call);

    return operation ? await perform(command, input, operation, signal, live) : browserText(PRIVATE_BROWSER, true);
  } catch {
    if (call.name === "agent_browser_snapshot" && input.vault && input.suspendRecovery)
      return browserText(
        "Canopy could not verify the page. If the browser was lost or sign-in expired, use agent_browser_vault_restore once with the original login and HTTPS URL. Never replay a previous action.",
        true,
      );

    return browserText(
      "Canopy could not verify the page or operation. Use a fresh snapshot or ask the owner to check Browser Preview and return control again.",
      true,
    );
  }
}
