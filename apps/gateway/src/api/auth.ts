import { WEB_VERSION_HEADER } from "@canopy/domain/release/web-version";
import { timingSafeEqual } from "node:crypto";
import { Code, ConnectError, createContextKey, type HandlerContext, type Interceptor } from "@connectrpc/connect";
import { ui } from "@canopy/contracts";
import { mobileIdentity, type MobileDevices } from "../core/mobile-devices.ts";

/** Authenticated BFF service token on the process listener. Never set on the public Network access listener. */
export const serviceIdentity = createContextKey(false);

/** Positive check for the private local channel: a device token, a linked peer or a missing identity never pass. */
export const localService = (context: HandlerContext) =>
  context.protocolName !== "canopy.link" && context.values.get(serviceIdentity) === true;

const bearerOf = (header: Headers) => /^Bearer\s+(\S+)$/i.exec(header.get("authorization") ?? "")?.[1] ?? "";

/**
 * The process listener: GatewayService accepts only the private BFF service token. Device tokens belong to
 * Network access. WorkerLinkService authenticates workers itself and is not affected.
 * `web` hears the version every caller reports, "" when it sends none.
 */
export function serviceTokenAuth(token: string, web?: (webVersion: string) => void): Interceptor {
  if (token.length < 32) throw new Error("UI service token must have at least 32 characters");
  const expected = Buffer.from(token);

  return (next) => async (request) => {
    if (request.service.typeName !== ui.GatewayService.typeName) return next(request);
    const presented = Buffer.from(bearerOf(request.header));

    if (presented.length !== expected.length || !timingSafeEqual(presented, expected))
      throw new ConnectError("Invalid UI service token", Code.Unauthenticated);
    request.contextValues.set(serviceIdentity, true);
    web?.(request.header.get(WEB_VERSION_HEADER) ?? "");

    return next(request);
  };
}

/**
 * The public Network access listener: GatewayService accepts only revocable tokens of paired phones and
 * desktops, scoped to the single owner. Each core service enforces ownership independently. The BFF service
 * token is never valid here, so no caller on this listener can reach the private local channel.
 */
export function deviceTokenAuth(mobile: MobileDevices): Interceptor {
  return (next) => async (request) => {
    if (request.service.typeName !== ui.GatewayService.typeName) return next(request);
    const bearer = bearerOf(request.header);
    const identity = await mobile.authenticate(bearer);

    if (!identity) throw new ConnectError("Invalid or revoked device token", Code.Unauthenticated);

    request.contextValues.set(mobileIdentity, identity);
    const controller = new AbortController();
    const release = mobile.track(identity.deviceId, controller);

    try {
      // Register before rechecking: a concurrent revoke cannot leave an authenticated stream open.
      if (!(await mobile.authenticate(bearer))) throw new ConnectError("Device revoked", Code.Unauthenticated);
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
