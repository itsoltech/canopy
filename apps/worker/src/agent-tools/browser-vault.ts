import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { abortable, requestDeadline } from "../agent-tools-mcp/protocol.ts";
import type { AutomationCall, AutomationContext } from "../agent-tools-mcp/session-policy.ts";
import { loginSecretValues } from "../runtime/project-login-values.ts";
import type { BrowserCdp } from "./browser-cdp.ts";
import { browserText } from "./browser-dialogs.ts";
import type { BrowserHandoffs } from "./browser-handoff.ts";
import { retireOrphanedSession, type BrowserLogins } from "./browser-logins.ts";
import { assertPrivateFieldsClear } from "./browser-private-fields.ts";
import { browserSessionQueue, type BrowserCommand } from "./browser-session.ts";
import { VAULT_FORM, VAULT_LANDING } from "./browser-vault-script.ts";
import type { ToolEnv } from "./paths.ts";
import { serializeAgentTool } from "./queue.ts";

const REVIEW = "Canopy could not verify sign-in. Do not retry. Ask the owner to check the browser and return control.";
const world = z.object({ executionContextId: z.number().int().positive() });
const valid = z.object({ result: z.object({ value: z.literal(true) }), exceptionDetails: z.never().optional() });

const handle = z.object({
  result: z.object({ type: z.literal("function"), objectId: z.string().min(1) }),
  exceptionDetails: z.never().optional(),
});

const blank = z.object({
  currentIndex: z.literal(0),
  entries: z.array(z.object({ url: z.literal("about:blank") })).length(1),
});

const empty = z.object({ cookies: z.array(z.never()).length(0) });

export function ephemeralBrowser(env: ToolEnv) {
  const home = env["HOME"] || env["USERPROFILE"];

  return !(
    !home ||
    existsSync(join(home, ".agent-browser", "config.json")) ||
    existsSync("agent-browser.json") ||
    Object.entries(env).some(
      ([key, value]) =>
        value &&
        /^AGENT_BROWSER_(?:CONFIG|PROFILE|STATE|RESTORE|SESSION_NAME|CDP|AUTO_CONNECT|PROVIDER|EXTENSION|HEADERS|AUTH|USER_DATA)/i.test(
          key,
        ),
    ) ||
    /--(?:user-data-dir|profile|load-extension|restore|remote-debugging|disable-web-security|ignore-certificate-errors(?:[=,\s]|$))/i.test(
      env["AGENT_BROWSER_ARGS"] ?? "",
    )
  );
}

// Only a newly launched ephemeral Chrome can supply a first login document. Do not infer
// freshness from a sign-in URL, or adopt the current tab of an existing daemon.
export async function pristineBrowser(cdp: BrowserCdp, env: ToolEnv, signal: AbortSignal) {
  if (!ephemeralBrowser(env)) return false;
  const deadline = requestDeadline([signal], 2_000);

  try {
    blank.parse(await abortable(cdp.send("Page.getNavigationHistory"), deadline.signal));
    empty.parse(await abortable(cdp.sendTo(undefined, "Storage.getCookies"), deadline.signal));

    return true;
  } catch {
    return false;
  } finally {
    deadline.dispose();
  }
}

export async function noteFreshPage(
  handoffs: BrowserHandoffs,
  session: string,
  command: BrowserCommand,
  call: AutomationCall,
  target: string,
  signal: AbortSignal,
) {
  const url = z.string().safeParse(call.arguments["url"]);
  const page = url.success && URL.parse(url.data);

  if (!page || page.protocol !== "https:" || page.username || page.password) return;
  const state = await assertPrivateFieldsClear(command, signal).catch(() => undefined);

  if (state?.single && state.targetId === target && state.scope && state.origin === page.origin)
    handoffs.freshPage(session, { document: state.document, scope: state.scope, url: page.href });
}

interface Form {
  cdp: BrowserCdp;
  sessionId: string;
  target: string;
  objectId: string;
}

async function evaluate(cdp: BrowserCdp, sessionId: string, frameId: string, expression: string) {
  const { executionContextId } = world.parse(
    await cdp.sendTo(sessionId, "Page.createIsolatedWorld", {
      frameId,
      worldName: "canopy-vault-" + crypto.randomUUID(),
    }),
  );

  return cdp.sendTo(sessionId, "Runtime.evaluate", {
    contextId: executionContextId,
    expression,
    silent: true,
    timeout: 1000,
  });
}

export async function prepareVaultForm(
  command: BrowserCommand,
  document: string,
  scope: string,
  signal: AbortSignal,
  expression = VAULT_FORM,
) {
  let form: Form | undefined;

  const page = await assertPrivateFieldsClear(command, signal, {
    document,
    scope,
    async read(cdp, sessionId, target) {
      const { result } = handle.parse(await evaluate(cdp, sessionId, target, expression));
      form = { cdp, sessionId, target, objectId: result.objectId };

      return "";
    },
    retain() {
      return !!form;
    },
  });

  if (!form || !page.single || !page.origin?.startsWith("https://")) {
    form?.cdp.close();
    throw new Error(REVIEW);
  }

  return { ...form, origin: page.origin, loader: page.loader, current: page.current };
}

// Poll only for a new document. Never repeat the submission, including after a timeout.
async function landing(command: BrowserCommand, scope: string, loader: string | undefined, signal: AbortSignal) {
  for (;;) {
    signal.throwIfAborted();
    const page = await assertPrivateFieldsClear(command, signal).catch(() => undefined);

    if (page) {
      if (page.scope !== scope) throw new Error(REVIEW);

      if (page.loader !== loader) {
        await assertPrivateFieldsClear(command, signal, {
          document: page.document,
          scope,
          async read(cdp, sessionId, frameId) {
            valid.parse(await evaluate(cdp, sessionId, frameId, VAULT_LANDING));

            return "";
          },
          retain: () => false,
        });

        return page.document;
      }
    }

    await Bun.sleep(100);
  }
}

export async function signIn(
  handoffs: BrowserHandoffs,
  session: string,
  command: BrowserCommand,
  grant: string,
  logins: BrowserLogins | undefined,
  context: AutomationContext | undefined,
  signal: AbortSignal,
) {
  signal.throwIfAborted();

  if (!logins || (handoffs.privateInput(session) === undefined && logins.entered.length)) throw new Error(REVIEW);
  const { input, document, scope } = handoffs.protectVault(session, grant);
  const form = await prepareVaultForm(command, document, scope, signal);

  try {
    const { cdp, sessionId, target, origin, objectId } = form;
    const lease = await abortable(logins.lease(grant, origin, context, signal), signal);

    if (!lease.ok) throw new Error(REVIEW);
    const { login } = lease;

    if (
      login.name !== grant ||
      !login.hide_username ||
      !login.username.trim() ||
      !login.password ||
      login.one_time_code_setup ||
      login.websites.length !== 1 ||
      login.websites[0] !== origin
    )
      throw new Error(REVIEW);

    input.maskField(login.username);
    input.maskField(login.password);

    // A previous blocked request may have led to the owner's explicit handback.
    logins.guard.takeBlocked();

    const guarded = await abortable(
      logins.protect(
        {
          name: grant,
          values: loginSecretValues(login),
          websites: [origin],
          vault: true,
        },
        [target],
        signal,
      ),
      signal,
    );

    const covered = logins.guard.coverage(target);

    if (!guarded || input.closed || !form.current() || !covered()) throw new Error(REVIEW);
    signal.throwIfAborted();
    valid.parse(
      await abortable(
        cdp.sendTo(sessionId, "Runtime.callFunctionOn", {
          objectId,
          functionDeclaration: "function(origin,user,pass){return this(origin,user,pass)}",
          arguments: [{ value: origin }, { value: login.username }, { value: login.password }],
          returnByValue: true,
          silent: true,
          timeout: 1500,
        }),
        signal,
      ),
    );

    const next = await landing(command, scope, form.loader, signal);

    if (input.closed || !covered() || logins.guard.takeBlocked().length) throw new Error(REVIEW);
    signal.throwIfAborted();
    input.returned(next);
    handoffs.confirmLogin(session, input);

    return browserText("Sign-in submitted. Check the filtered snapshot for the result. Do not repeat the submission.");
  } finally {
    form.cdp.close();
  }
}

export async function vaultSignIn(
  handoffs: BrowserHandoffs,
  session: string,
  command: BrowserCommand,
  grant: string,
  logins: () => BrowserLogins | undefined,
  context: AutomationContext | undefined,
  signal: AbortSignal,
) {
  return withVaultSession(
    handoffs,
    session,
    command,
    signal,
    async (active) => {
      await retireOrphanedSession(session, command, active);

      return signIn(handoffs, session, command, grant, logins(), context, active);
    },
    REVIEW,
  );
}

export async function withVaultSession(
  handoffs: BrowserHandoffs,
  session: string,
  _command: BrowserCommand,
  signal: AbortSignal,
  work: (active: AbortSignal) => Promise<CallToolResult>,
  failure: string,
) {
  // Drain ordinary viewers outside the session queue. Hold the exclusive reservation until
  // all work has stopped even if the request disconnects. The owner can still recover manually.
  const reservation = new AbortController();
  const deadline = requestDeadline([signal], 15_000);

  try {
    const watch = handoffs.watch(
      session,
      "manual",
      reservation.signal,
      async () => {},
      () => {},
    );

    try {
      if (!watch.ready || watch.handoff.recovering) throw new Error(REVIEW);
      await abortable(watch.ready(), deadline.signal);

      return await serializeAgentTool(browserSessionQueue(session), async () => {
        deadline.signal.throwIfAborted();

        return work(deadline.signal);
      });
    } finally {
      watch.release();
    }
  } catch {
    return browserText(failure, true);
  } finally {
    reservation.abort();
    deadline.dispose();
  }
}
