import { create } from "@bufbuild/protobuf";
import { EmptySchema } from "@bufbuild/protobuf/wkt";
import { ui } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { notifyDrafts, ownDraftWriteDevice, subscribeDrafts } from "../drafts/events.ts";
import type { GatewayCore } from "../core/core.ts";
import { coreState } from "../core/core-context.ts";
import { actorUserId } from "./actor.ts";
import { ownerComposerDrafts } from "../drafts/repository.ts";
import { Invalid, NotFound } from "../store/errors.ts";
import { SettingsConflict } from "../store/settings.ts";
import { InvalidError, UnavailableError } from "../core/core.ts";
import { unwrap } from "./ui-errors.ts";
import type { UiHandlers } from "./ui-service.ts";
import { remoteDraftTitle } from "../drafts/target.ts";
import { reconcileDraftDelivery } from "../drafts/reconcile.ts";

/** Never pass SQL causes (which can contain the payload) to the general logging guard. */
export async function draftGuard<A>(run: () => Promise<A>): Promise<A> {
  try {
    return await run();
  } catch (cause) {
    const error = unwrap(cause);

    if (cause instanceof ConnectError) throw cause;

    if (error instanceof NotFound) throw new ConnectError(error.message, Code.NotFound);

    if (error instanceof Invalid || error instanceof InvalidError)
      throw new ConnectError(error.message, Code.InvalidArgument);

    if (error instanceof UnavailableError) throw new ConnectError(error.message, Code.Unavailable);

    if (error instanceof SettingsConflict) throw new ConnectError(error.message, Code.FailedPrecondition);
    throw new ConnectError("Could not save or load drafts. Check the connection, then retry.", Code.Internal);
  }
}

export function composerDraftHandlers(
  core: GatewayCore,
): Pick<
  UiHandlers,
  | "saveComposerDraft"
  | "listComposerDrafts"
  | "continueComposerDraft"
  | "deleteComposerDraft"
  | "watchComposerDrafts"
  | "getComposerDraftDelivery"
> {
  return {
    getComposerDraftDelivery: (request, context) =>
      draftGuard(() => reconcileDraftDelivery(core, request, context.signal)),
    saveComposerDraft: (request, context) =>
      draftGuard(async () => {
        const userId = actorUserId(core, context);
        const title = await remoteDraftTitle(core, request.draft?.target, context.signal);

        const {
          draft: saved,
          clock,
          ownOnly,
        } = await core[coreState].actions.run(ownerComposerDrafts(userId).save(request, title));

        notifyDrafts(core, ownOnly ? { revision: clock, deviceId: saved.deviceId } : undefined);

        return saved;
      }),
    listComposerDrafts: (request, context) =>
      draftGuard(() => core[coreState].actions.run(ownerComposerDrafts(actorUserId(core, context)).list(request))),
    continueComposerDraft: (request, context) =>
      draftGuard(async () => {
        const userId = actorUserId(core, context);

        const saved = await core[coreState].actions.run(ownerComposerDrafts(userId).continue(request));

        notifyDrafts(core);

        return saved;
      }),
    deleteComposerDraft: (request, context) =>
      draftGuard(async () => {
        const userId = actorUserId(core, context);
        await core[coreState].actions.run(ownerComposerDrafts(userId).remove(request));

        notifyDrafts(core);

        return create(EmptySchema);
      }),
    watchComposerDrafts: async function* (request, context) {
      const userId = actorUserId(core, context);
      let revision = request.afterRevision;
      let emitted = false;
      const subscription = subscribeDrafts(core);
      const close = () => subscription.close();
      context.signal.addEventListener("abort", close, { once: true });
      subscription.channel.push(true);

      try {
        for await (const _change of subscription.channel) {
          if (context.signal.aborted) return;

          const next = await draftGuard(() => core[coreState].actions.run(ownerComposerDrafts(userId).clock()));

          if (next !== revision || (request.includeInitial && !emitted)) {
            const deviceId = emitted ? ownDraftWriteDevice(core, revision, next) : "";
            revision = next;
            emitted = true;
            yield create(ui.ComposerDraftChangeSchema, { revision, deviceId });
          }
        }
      } finally {
        context.signal.removeEventListener("abort", close);
        close();
      }
    },
  };
}
