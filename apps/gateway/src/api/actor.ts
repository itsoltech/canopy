import { Code, ConnectError, createContextKey, type HandlerContext } from "@connectrpc/connect";
import { coreState } from "../core/core-context.ts";
import type { GatewayCore } from "../core/core.ts";
import type { DeviceIdentity } from "../core/device-auth-cache.ts";

type Owner = { readonly userId: string; readonly role: "owner" };

/** The private BFF service token on the process listener. Never issued on the public Network access listener. */
export type LocalServiceActor = Owner & { readonly authKind: "localService" };

/** A paired phone or desktop with a revocable token on the Network access listener. */
export type DeviceActor = Owner & {
  readonly authKind: "device";
  readonly deviceId: string;
  readonly clientKind: "mobile" | "desktop";
};

/** Who calls GatewayService. Built once by the listener's authentication interceptor and never changed. */
export type ActorContext = LocalServiceActor | DeviceActor;

export const actorContext = createContextKey<ActorContext | undefined>(undefined, {
  description: "Authenticated GatewayService caller",
});

export const localServiceActor = (userId: string): LocalServiceActor =>
  Object.freeze({ authKind: "localService", role: "owner", userId });

/** `undefined` for a client kind outside the schema's check constraint, so the token is refused. */
export function deviceActor(identity: DeviceIdentity): DeviceActor | undefined {
  const { clientKind, deviceId, userId } = identity;

  if (clientKind !== "mobile" && clientKind !== "desktop") return undefined;

  return Object.freeze({ authKind: "device", role: "owner", userId, deviceId, clientKind });
}

/**
 * The authenticated caller of this request. Linked peers and internal calls (`canopy.link`) build their own
 * context and never carry an actor: their home authorizes them through the computer link.
 */
export const actorOf = (context: HandlerContext): ActorContext | undefined =>
  context.protocolName === "canopy.link" ? undefined : context.values.get(actorContext);

/** Fail closed: a request that reached a handler without an authenticated caller is refused. */
export function requireActor(context: HandlerContext): ActorContext {
  const actor = actorOf(context);

  if (!actor) throw new ConnectError("Gateway authentication is required", Code.Unauthenticated);

  return actor;
}

/** Positive check for the private local channel: a device token, a linked peer or a missing actor never pass. */
export const localService = (context: HandlerContext) => actorOf(context)?.authKind === "localService";

export function deviceOf(context: HandlerContext): DeviceActor | undefined {
  const actor = actorOf(context);

  return actor?.authKind === "device" ? actor : undefined;
}

/** The single owner of this gateway. The process listener stamps it on the BFF actor. */
export const ownerUserId = (core: GatewayCore) => core[coreState].options.userId;

/** The caller, only when it acts for this gateway's owner. */
export function ownerActor(core: GatewayCore, context: HandlerContext): ActorContext | undefined {
  const actor = actorOf(context);

  return actor?.userId === ownerUserId(core) ? actor : undefined;
}

/**
 * The user whose records this call reads or writes. Linked peers and internal calls carry no actor and act for
 * this gateway's owner, as before; every listener authenticates GatewayService before a handler runs.
 */
export const actorUserId = (core: GatewayCore, context: HandlerContext) =>
  actorOf(context)?.userId ?? ownerUserId(core);
