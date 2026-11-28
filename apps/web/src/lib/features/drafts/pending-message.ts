import { fromBinary, toBinary } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";

export type PendingMessage = { message: ui.SendMessageRequest; target?: ui.SwitchThreadProviderRequest | undefined };

export function restorePending(entry: ui.LocalComposerDraft): PendingMessage | undefined {
  if (entry.pendingSwitch.length) {
    const target = fromBinary(ui.SwitchThreadProviderRequestSchema, entry.pendingSwitch);

    return target.message ? { target, message: target.message } : undefined;
  }

  if (entry.pendingSend.length) return { message: fromBinary(ui.SendMessageRequestSchema, entry.pendingSend) };
}

/** A switch has its own wire envelope. A plain send keeps the original storage format. */
export function persistPending(pending: PendingMessage | undefined) {
  if (pending?.target) return { pendingSwitch: toBinary(ui.SwitchThreadProviderRequestSchema, pending.target) };

  return pending ? { pendingSend: toBinary(ui.SendMessageRequestSchema, pending.message) } : {};
}
