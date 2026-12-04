import type { DescMethod } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { diagnosticMethodId as methodId } from "@canopy/domain/diagnostics";

export type RegisteredMethod = { id: number; name: string; layer: string; stream: boolean; interactive: boolean };

/**
 * Stable across additive contracts; descriptor collisions are a startup error, never merged series. A domain UI
 * service method counts as its GatewayService twin, so one operation keeps one series whichever path carried it.
 */
export function registered(called: DescMethod, layer = "rpc"): RegisteredMethod {
  const method = ui.gatewayMethodOf(called) ?? called;
  const name = `${method.parent.typeName}/${method.name}`;

  return {
    id: methodId(`${layer}:${name}`),
    name,
    layer,
    stream: method.methodKind !== "unary",
    interactive: method.methodKind === "unary" && !/Import|Update|Install|Generate|Clone|Move|Ssh/.test(method.name),
  };
}
