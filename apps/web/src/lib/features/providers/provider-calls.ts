import { create, type DescMessage, type MessageInitShape } from "@bufbuild/protobuf";
import { InstalledAcpAgentSchema, ui } from "@canopy/contracts";
import { requestJson } from "#lib/shared/http.ts";
import { decode, encode } from "#lib/shared/wire.ts";

/** POST /api/providers/<action>: request and response messages of each action. */
const actions = {
  "acp-search": [ui.ListAcpRegistryAgentsRequestSchema, ui.ListAcpRegistryAgentsResponseSchema],
  "acp-install": [ui.InstallAcpRegistryAgentRequestSchema, InstalledAcpAgentSchema],
  save: [ui.SaveProviderInstanceRequestSchema, ui.SaveProviderInstanceResponseSchema],
  delete: [ui.DeleteProviderInstanceRequestSchema, ui.DeleteProviderInstanceResponseSchema],
  workers: [ui.SetInstanceWorkersRequestSchema, ui.SetInstanceWorkersResponseSchema],
  worker: [ui.SetInstanceWorkerRequestSchema, ui.SetInstanceWorkerResponseSchema],
  models: [ui.SetInstanceModelsRequestSchema, ui.SetInstanceModelsResponseSchema],
  refresh: [ui.RefreshProvidersRequestSchema, ui.RefreshProvidersResponseSchema],
  login: [ui.StartProviderLoginRequestSchema, ui.StartProviderLoginResponseSchema],
  complete: [ui.CompleteProviderLoginRequestSchema, ui.CompleteProviderLoginResponseSchema],
  logout: [ui.LogoutProviderRequestSchema, ui.LogoutProviderResponseSchema],
  move: [ui.MoveInstanceToProxyRequestSchema, ui.SaveProviderInstanceResponseSchema],
} as const satisfies Record<string, readonly [DescMessage, DescMessage]>;

export type ProviderAction = keyof typeof actions;

export const providerActions = actions;
export const providerGatewayHeader = "x-canopy-gateway-scope";

type RequestOf<A extends ProviderAction> = (typeof actions)[A][0];

type ResponseOf<A extends ProviderAction> = (typeof actions)[A][1];

export async function providerCall<A extends ProviderAction>(
  action: A,
  request: MessageInitShape<RequestOf<A>>,
  timeoutMs = 30_000,
  signal?: AbortSignal,
  gatewayScope?: string,
): Promise<import("@bufbuild/protobuf").MessageShape<ResponseOf<A>>> {
  const requestSchema: RequestOf<A> = actions[action][0];
  const responseSchema: ResponseOf<A> = actions[action][1];
  const message = create(requestSchema, request);

  const json = await requestJson(
    "POST",
    `/api/providers/${action}`,
    encode(requestSchema, message),
    timeoutMs,
    signal,
    gatewayScope === undefined ? undefined : { [providerGatewayHeader]: gatewayScope },
  );

  return decode(responseSchema, json);
}

export async function listInstances(gatewayScope: string): Promise<ui.ProviderInstance[]> {
  const body = await requestJson("GET", "/api/providers", undefined, undefined, undefined, {
    [providerGatewayHeader]: gatewayScope,
  });

  return decode(ui.ListProviderInstancesResponseSchema, body).instances;
}
