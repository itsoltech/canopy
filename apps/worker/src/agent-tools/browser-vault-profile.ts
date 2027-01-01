import { z } from "zod";
import { abortable } from "../agent-tools-mcp/protocol.ts";
import type { AutomationContext } from "../agent-tools-mcp/session-policy.ts";
import { encodedVariants } from "../runtime/project-login-values.ts";
import { browserText } from "./browser-dialogs.ts";
import type { BrowserHandoffs } from "./browser-handoff.ts";
import { retireOrphanedSession, type BrowserLoginAccess, type BrowserLogins } from "./browser-logins.ts";
import type { BrowserCommand } from "./browser-session.ts";
import { prepareVaultForm, withVaultSession } from "./browser-vault.ts";
import { PROFILE_FORM } from "./browser-vault-profile-script.ts";

const REVIEW =
  "Canopy could not verify the address form. Do not retry. Hand the browser to the owner to check the page.";

const field = z.enum(["full_name", "company", "tax_id", "address", "city", "postal_code", "country", "email", "phone"]);

const text = z
  .string()
  .max(2048)
  .refine((value) => !!value.trim() && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|(?:\d[ -]?){12,19}/u.test(value));

const profile = z.strictObject({
  name: z.uuid(),
  origin: z.string(),
  operation: z.enum(["billing", "shipping"]),
  values: z.record(
    z.string().refine((key) => field.safeParse(key).success),
    text,
  ),
});

const applied = z.object({ result: z.object({ value: z.literal(true) }), exceptionDetails: z.never().optional() });

async function readProfile(
  access: BrowserLoginAccess,
  context: AutomationContext | undefined,
  grant: string,
  origin: string,
  signal: AbortSignal,
) {
  if (!context?.leaseLogin) throw new Error(REVIEW);
  const lease = await abortable(context.leaseLogin(grant, origin, signal), signal);

  if (!lease.ok) throw new Error(REVIEW);
  const raw = access.read(lease.turnId, lease.requestId);

  if (!raw || raw.length > 128 * 1024) throw new Error(REVIEW);
  const data = profile.parse(JSON.parse(raw));

  if (data.name !== grant || data.origin !== origin || !Object.keys(data.values).length) throw new Error(REVIEW);

  return { data, current: () => access.read(lease.turnId, lease.requestId) === raw };
}

export function vaultFill(
  handoffs: BrowserHandoffs,
  session: string,
  command: BrowserCommand,
  grant: string,
  logins: () => BrowserLogins | undefined,
  access: BrowserLoginAccess,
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
      const credentials = logins();

      if (!credentials || (handoffs.privateInput(session) === undefined && credentials.entered.length))
        throw new Error(REVIEW);
      active.throwIfAborted();
      const { input, document, scope } = handoffs.protectVault(session, grant, true);
      const form = await prepareVaultForm(command, document, scope, active, PROFILE_FORM);
      const { cdp, sessionId, target, origin, objectId } = form;
      let retained = false;

      try {
        const { data, current } = await readProfile(access, context, grant, origin, active);
        const values = Object.values(data.values);

        for (const value of values) input.maskField(value);

        const guarded = await abortable(
          credentials.protect(
            {
              name: grant,
              values: values.flatMap(encodedVariants),
              websites: [origin],
              vault: true,
            },
            [target],
            active,
          ),
          active,
        );

        const covered = credentials.guard.coverage(target);

        if (!guarded || !covered() || !form.current() || input.closed) throw new Error(REVIEW);

        // Native setters emit no events, but scripts can poll values independently.
        // Suspend page code and network requests before writing, including on cancellation.
        const disabled = await abortable(
          cdp.sendTo(sessionId, "Emulation.setScriptExecutionDisabled", { value: true }),
          active,
        );

        z.object({}).parse(disabled);
        active.throwIfAborted();

        if (!current() || !covered() || !form.current() || input.closed) throw new Error(REVIEW);
        const release = credentials.guard.holdForReview();
        input.releaseProfile = () => {
          release();
          cdp.close();
        };

        retained = true;
        applied.parse(
          await abortable(
            cdp.sendTo(sessionId, "Runtime.callFunctionOn", {
              objectId,
              functionDeclaration: "function(origin,operation,values){return this(origin,operation,values)}",
              arguments: [{ value: origin }, { value: data.operation }, { value: data.values }],
              returnByValue: true,
              silent: true,
              timeout: 1500,
            }),
            active,
          ),
        );
        active.throwIfAborted();

        if (input.closed || !form.current() || !covered()) throw new Error(REVIEW);

        // Leave input.document empty. Only a live owner's explicit return can authorize actions.
        return browserText(
          "Address details filled without submitting. Hand the browser to the owner now to review and submit or clear the form. Do not retry.",
        );
      } finally {
        if (!retained) cdp.close();
      }
    },
    REVIEW,
  );
}
