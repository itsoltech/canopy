import { error, json } from "@sveltejs/kit";
import type { DescMessage, Message } from "@bufbuild/protobuf";
import type { CallOptions } from "@connectrpc/connect";
import { readMessage } from "#lib/server/body.ts";
import { call, clientPreferencesScope } from "#lib/server/gateway.ts";
import { providerActions, providerGatewayHeader, type ProviderAction } from "#lib/features/providers/provider-calls.ts";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

/**
 * Changes to provider instances (docs/ui-api.md): save, delete, workers (where it runs), worker (on/off and overrides
 * on one worker), models, refresh, login. A stale `expectedRevision` is a 409; an instance in use cannot be deleted (409).
 */
const methods = {
  "acp-search": "listAcpRegistryAgents",
  "acp-install": "installAcpRegistryAgent",
  save: "saveProviderInstance",
  delete: "deleteProviderInstance",
  workers: "setInstanceWorkers",
  worker: "setInstanceWorker",
  models: "setInstanceModels",
  refresh: "refreshProviders",
  login: "startProviderLogin",
  complete: "completeProviderLogin",
  logout: "logoutProvider",
  move: "moveInstanceToProxy",
} as const satisfies Record<ProviderAction, string>;

const operationTimeout: Partial<Record<ProviderAction, number>> = {
  "acp-search": 45_000,
  "acp-install": 620_000,
  refresh: 70_000,
  login: 70_000,
};

const isProviderAction = (action: string): action is ProviderAction => Object.hasOwn(methods, action);

export const POST: RequestHandler = async ({ params, request }) => {
  const { action } = params;

  if (!isProviderAction(action)) error(404, "unknown action");
  const [requestSchema, responseSchema]: readonly [DescMessage, DescMessage] = providerActions[action];
  const body = await readMessage(request, requestSchema);
  const method = methods[action];
  const expected = request.headers.get(providerGatewayHeader);

  if (expected !== null && expected !== clientPreferencesScope())
    error(409, "The gateway changed. Reopen provider settings.");

  const options: CallOptions = { signal: request.signal, timeoutMs: operationTimeout[action] };

  const response = await call((api) =>
    // SAFETY: `providerActions[action]` holds the request and response schemas of the gateway method
    // `methods[action]`, and `body` was decoded with that request schema.
    (api[method] as (request: Message, options?: CallOptions) => Promise<Message>)(body, options),
  );

  return json(encode(responseSchema, response));
};
