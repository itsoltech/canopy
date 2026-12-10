import { WEB_VERSION_HEADER } from "@canopy/domain/release/web-version";
import { timingSafeEqual } from "node:crypto";
import { Code, ConnectError, type Interceptor } from "@connectrpc/connect";
import type { MobileDevices } from "../core/mobile-devices.ts";
import { actorContext, deviceActor, localServiceActor } from "./actor.ts";
import { isUiService } from "./ui-services.ts";

const bearerOf = (header: Headers) => /^Bearer\s+(\S+)$/i.exec(header.get("authorization") ?? "")?.[1] ?? "";

/**
 * The process listener: GatewayService and its domain services (UI_SERVICES) accept only the private BFF service
 * token, which acts for `ownerUserId`. Device tokens belong to Network access. WorkerLinkService authenticates workers itself and is
 * not affected. `web` hears the version every caller reports, "" when it sends none.
 */
export function serviceTokenAuth(token: string, ownerUserId: string, web?: (webVersion: string) => void): Interceptor {
  if (token.length < 32) throw new Error("UI service token must have at least 32 characters");

  if (!ownerUserId) throw new Error("UI service token needs the gateway owner");
  const expected = Buffer.from(token);
  const actor = localServiceActor(ownerUserId);

  return (next) => async (request) => {
    if (!isUiService(request.service.typeName)) return next(request);
    const presented = Buffer.from(bearerOf(request.header));

    if (presented.length !== expected.length || !timingSafeEqual(presented, expected))
      throw new ConnectError("Invalid UI service token", Code.Unauthenticated);
    request.contextValues.set(actorContext, actor);
    web?.(request.header.get(WEB_VERSION_HEADER) ?? "");

    return next(request);
  };
}

/**
 * The public Network access listener: every UI service (UI_SERVICES) accepts only revocable tokens of paired phones
 * and desktops, scoped to the single owner. Each core service enforces ownership independently. The BFF service
 * token is never valid here, so no caller on this listener can reach the private local channel.
 */
export function deviceTokenAuth(mobile: Pick<MobileDevices, "admit">): Interceptor {
  return (next) => async (request) => {
    if (!isUiService(request.service.typeName)) return next(request);
    const controller = new AbortController();
    // Checks the token and registers the stream in one step: a concurrent revoke fails it or aborts it.
    const admitted = await mobile.admit(bearerOf(request.header), controller);

    if (!admitted) throw new ConnectError("Invalid or revoked device token", Code.Unauthenticated);
    const { release } = admitted;
    const actor = deviceActor(admitted.identity);

    if (!actor) {
      release();
      throw new ConnectError("Invalid or revoked device token", Code.Unauthenticated);
    }

    request.contextValues.set(actorContext, actor);

    try {
      controller.signal.throwIfAborted();
      const signal = AbortSignal.any([request.signal, controller.signal]);
      const response = await next({ ...request, signal });

      if (!response.stream) {
        // This RPC revokes its own token and returns only an empty acknowledgement after success.
        if (request.method.name !== "UnpairMobileDevice") controller.signal.throwIfAborted();
        release();

        return response;
      }

      return {
        ...response,
        message: (async function* () {
          try {
            for await (const message of response.message) {
              controller.signal.throwIfAborted();
              yield message;
            }

            controller.signal.throwIfAborted();
          } finally {
            release();
          }
        })(),
      };
    } catch (error) {
      release();
      throw error;
    }
  };
}
