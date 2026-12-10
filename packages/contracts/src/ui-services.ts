import type { DescMethod } from "@bufbuild/protobuf";
import {
  BotService,
  ComputerService,
  ConnectorService,
  DiagnosticsService,
  GitHubService,
  ThreadService,
} from "./gen/canopy/ui/v1/domain_services_pb.ts";
import { GatewayService } from "./gen/canopy/ui/v1/gateway_pb.ts";

/**
 * Domain-scoped views of GatewayService (domain_services.proto, docs/ui-api.md). Each rpc is the GatewayService
 * rpc of the same name, request and response; the gateway serves both paths with one handler stack.
 */
export const DOMAIN_SERVICES = [
  BotService,
  GitHubService,
  DiagnosticsService,
  ComputerService,
  ConnectorService,
  ThreadService,
] as const;

export type DomainService = (typeof DOMAIN_SERVICES)[number];

const gatewayMethods = new Map(GatewayService.methods.map((method) => [method.name, method]));

/** Only exact twins: the same name, kind, request and response descriptors. A drifted rpc has no twin. */
const twins = new Map<DescMethod, DescMethod>(
  DOMAIN_SERVICES.flatMap((service) =>
    service.methods.flatMap((method) => {
      const twin = gatewayMethods.get(method.name);

      return twin &&
        twin.methodKind === method.methodKind &&
        twin.input === method.input &&
        twin.output === method.output
        ? [[method, twin] as const]
        : [];
    }),
  ),
);

/**
 * The GatewayService method a UI method stands for: the method itself on GatewayService, its exact GatewayService
 * twin on a domain service and undefined on any other service. Diagnostics, maintenance admission and client
 * fallbacks key on it, so one operation has one identity whichever path carried it.
 */
export function gatewayMethodOf<M extends DescMethod>(method: M): M | undefined {
  if (method.parent.typeName === GatewayService.typeName) return method;
  const twin = twins.get(method);

  // SAFETY: A twin is recorded only with the same kind, input and output descriptors, so it has M's shape.
  return twin as M | undefined;
}
