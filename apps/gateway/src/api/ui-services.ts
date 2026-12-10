import { ui } from "@canopy/contracts";
import type { ConnectRouter, ServiceImpl } from "@connectrpc/connect";

export type UiHandlers = ServiceImpl<typeof ui.GatewayService>;

/** Domain-scoped views of GatewayService (domain_services.proto). They share its handlers, policy and diagnostics. */
export const DOMAIN_UI_SERVICES = ui.DOMAIN_SERVICES;

/**
 * Every service of the owner's UI API. Listener authentication, actor assignment and maintenance admission treat
 * each one exactly like GatewayService. Pairing, desktop control and worker services authenticate themselves.
 */
export const UI_SERVICES = [ui.GatewayService, ...DOMAIN_UI_SERVICES] as const;

const uiServiceNames = new Set<string>(UI_SERVICES.map((service) => service.typeName));

export const isUiService = (typeName: string) => uiServiceNames.has(typeName);

type RouterOptions = Parameters<ConnectRouter["service"]>[2];

export type UiServiceRoute = (router: ConnectRouter, options?: RouterOptions) => void;

/**
 * Serves `service` with the GatewayService handler stack. The compiler checks that `handlers` implements each of
 * its methods with the same request, response and kind; the router reads only those methods.
 */
export function pickUiService<S extends ui.DomainService>(
  handlers: NoInfer<ServiceImpl<S>>,
  service: S,
): UiServiceRoute {
  return (router, options) => router.service(service, handlers, options);
}

/** One route per domain service, all backed by the same wrapped handlers as GatewayService. */
export function domainUiRoutes(handlers: UiHandlers): UiServiceRoute[] {
  const routes = [
    pickUiService(handlers, ui.BotService),
    pickUiService(handlers, ui.GitHubService),
    pickUiService(handlers, ui.DiagnosticsService),
    pickUiService(handlers, ui.ComputerService),
    pickUiService(handlers, ui.ConnectorService),
    pickUiService(handlers, ui.ThreadService),
  ];

  if (routes.length !== DOMAIN_UI_SERVICES.length) throw new Error("Every domain UI service needs a route");

  return routes;
}

/** A domain rpc without an exact GatewayService twin would bypass its policy entry; refuse to start. */
for (const service of DOMAIN_UI_SERVICES)
  for (const method of service.methods)
    if (!ui.gatewayMethodOf(method))
      throw new Error(`${service.typeName}/${method.name} is not a GatewayService method`);
