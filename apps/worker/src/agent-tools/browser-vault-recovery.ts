import type { AutomationContext } from "../agent-tools-mcp/session-policy.ts";
import type { LocalAutomationServer } from "../agent-tools-mcp/stdio.ts";
import { browserText } from "./browser-dialogs.ts";
import type { BrowserHandoffs } from "./browser-handoff.ts";
import { forgetSessionLogins, type BrowserLogins } from "./browser-logins.ts";
import { assertPrivateFieldsClear } from "./browser-private-fields.ts";
import { attachActiveTab, browserEndpoint, type BrowserCommand } from "./browser-session.ts";
import { ephemeralBrowser, prepareVaultForm, pristineBrowser, signIn, withVaultSession } from "./browser-vault.ts";
import type { ToolEnv } from "./paths.ts";

type Next = Parameters<NonNullable<LocalAutomationServer["managed"]>["call"]>[2];

const REVIEW =
  "Canopy could not safely restore sign-in. Do not retry sign-in or any previous action. Ask the owner to check Browser Preview.";

// A changed page, a stale snapshot or a CDP failure alone does not prove expiry.
// Verify the original sign-in URL and the strict, empty login form on the bound tab.
async function expired(command: BrowserCommand, url: string, scope: string, signal: AbortSignal) {
  const page = await assertPrivateFieldsClear(command, signal);

  if (!page.single || page.scope !== scope || !page.matchesUrl(url)) return false;
  const form = await prepareVaultForm(command, page.document, scope, signal);

  try {
    return form.current();
  } finally {
    form.cdp.close();
  }
}

async function freshLoginPage(
  session: string,
  command: BrowserCommand,
  url: string,
  env: ToolEnv,
  signal: AbortSignal,
  next: Next,
) {
  // Never reuse a daemon's current window. Verify the blank profile before navigating.
  const blank = await next({ name: "agent_browser_open", arguments: { session } }, signal);

  if (!blank || blank.isError) throw new Error(REVIEW);
  const cdp = await attachActiveTab(command, signal);

  if (!cdp) throw new Error(REVIEW);

  try {
    if (!cdp.targetId || !(await pristineBrowser(cdp, env, signal))) throw new Error(REVIEW);
    const opened = await next({ name: "agent_browser_open", arguments: { session, url } }, signal);

    if (!opened || opened.isError) throw new Error(REVIEW);
    const state = await assertPrivateFieldsClear(command, signal);

    if (!state.single || state.targetId !== cdp.targetId || !state.scope || !state.matchesUrl(url))
      throw new Error(REVIEW);

    return { document: state.document, scope: state.scope, url };
  } finally {
    cdp.close();
  }
}

export function vaultRestore(
  handoffs: BrowserHandoffs,
  session: string,
  command: BrowserCommand,
  grant: string,
  url: string,
  env: ToolEnv,
  logins: () => BrowserLogins | undefined,
  context: AutomationContext | undefined,
  signal: AbortSignal,
  next: Next,
) {
  return withVaultSession(
    handoffs,
    session,
    command,
    signal,
    async (active) => {
      const page = URL.parse(url);

      if (
        !context?.leaseLogin ||
        !page ||
        page.protocol !== "https:" ||
        page.username ||
        page.password ||
        !ephemeralBrowser(env)
      )
        throw new Error(REVIEW);
      const previous = handoffs.recoverySource(session, grant, page.href);
      const endpoint = await browserEndpoint(command, active);

      if (
        previous &&
        endpoint &&
        (!previous.vault || !(await expired(command, page.href, previous.vault.scope, active)))
      )
        throw new Error(REVIEW);

      // A restart lost the old redactions. Close even a surviving browser before
      // discarding login protection. Consume first so a crash cannot replay the login.
      active.throwIfAborted();
      const replace = handoffs.consumeRecovery(session, grant, page.href);

      if (endpoint) await command(["close"], active);

      if ((await browserEndpoint(command, active)) !== undefined) throw new Error(REVIEW);
      forgetSessionLogins(session);
      const fresh = await freshLoginPage(session, command, page.href, env, active, next);

      active.throwIfAborted();
      const credentials = logins();

      if (!credentials || credentials.entered.length) throw new Error(REVIEW);
      replace(fresh);
      await signIn(handoffs, session, command, grant, credentials, context, active);

      return browserText(
        "Sign-in submitted in a new browser. Verify the current state with a filtered snapshot. Never replay previous actions, submit an order or repeat a payment.",
      );
    },
    REVIEW,
  );
}
