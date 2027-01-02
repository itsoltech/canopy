import { fromJsonString, toJson } from "@bufbuild/protobuf";
import { isJsonObject } from "@canopy/domain";
import { ui } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect, Option, Schema } from "effect";
import { opaqueValue, type Database } from "../store-records.ts";
import { ToolInputError } from "../tools-definition.ts";
import { WebhookDispatcher, type Options } from "./dispatcher.ts";
import { validateWebhookUrl } from "./http.ts";
import { byWebhook, createInput, updateInput, type CreateInput, type UpdateInput } from "./inputs.ts";
import {
  createSubscription,
  deleteSubscription,
  listSubscriptions,
  requireGrant,
  subscription,
  updateSubscription,
  type Grant,
  type GrantScope,
} from "./subscriptions.ts";

export interface WebhookAccess extends Grant {
  service: WebhookService;
}

const parseCreate = Schema.decodeUnknownOption(createInput, { onExcessProperty: "error" });
const parseUpdate = Schema.decodeUnknownOption(updateInput, { onExcessProperty: "error" });

export class WebhookService {
  readonly #dispatch: WebhookDispatcher;
  readonly wake: () => void;
  constructor(readonly options: Options) {
    this.#dispatch = new WebhookDispatcher(options);
    this.wake = this.#dispatch.wake;
  }

  start(accepting: () => boolean) {
    this.#dispatch.start(accepting);
  }

  pauseMcp() {
    this.#dispatch.cancel((row) => row.grant_id !== null);
  }

  recheckGrants() {
    return this.#dispatch.recheckGrants();
  }

  revoke(id: string) {
    this.#dispatch.cancel((row) => row.grant_id === id);
  }

  close() {
    return this.#dispatch.close();
  }

  #run<A, E>(
    grant: Grant | undefined,
    work: (sql: Database, scope: GrantScope, clientId: string) => Effect.Effect<A, E>,
  ) {
    return this.#dispatch.run((sql) => {
      const scope = { ownerId: this.options.ownerId, now: this.#dispatch.now(), ...(grant && { grant }) };

      return Effect.flatMap(requireGrant(sql, scope), (clientId) => work(sql, scope, clientId));
    });
  }

  async #validate(url: string, signal: AbortSignal) {
    try {
      await validateWebhookUrl(url, AbortSignal.any([signal, AbortSignal.timeout(10_000)]));
    } catch {
      throw new ToolInputError("Enter a public HTTPS URL without embedded credentials or a fragment.");
    }
  }

  async create(grant: Grant | undefined, input: CreateInput, signal: AbortSignal) {
    await this.#validate(input.url, signal);
    signal.throwIfAborted();

    return this.#run(grant, (sql, scope, clientId) =>
      createSubscription(sql, scope, this.options.secretsKey, clientId, input),
    );
  }

  list(grant?: Grant) {
    return this.#run(grant, listSubscriptions);
  }

  async update(grant: Grant | undefined, input: UpdateInput, signal: AbortSignal) {
    if (input.url) await this.#validate(input.url, signal);
    signal.throwIfAborted();

    const { cancel, result } = await this.#run(grant, (sql, scope) =>
      updateSubscription(sql, scope, this.options.secretsKey, input),
    );

    if (cancel) this.#dispatch.cancel((row) => row.id === input.webhookId);

    return result;
  }

  async delete(grant: Grant | undefined, id: string) {
    const result = await this.#run(grant, (sql, scope) => deleteSubscription(sql, scope, id));
    this.#dispatch.cancel((row) => row.id === id);

    return result;
  }

  async test(grant: Grant | undefined, id: string, signal: AbortSignal) {
    const row = await this.#run(grant, (sql, scope) => subscription(sql, scope, id));

    return this.#dispatch.test(row, signal);
  }

  #logs(id: string) {
    return this.#run(undefined, (sql, scope) =>
      Effect.gen(function* () {
        yield* subscription(sql, scope, id);

        const deliveries = yield* sql`SELECT id,event,timestamp,status_code AS statusCode,attempt_count AS attemptCount,
        latency_ms AS latencyMs,error FROM external_mcp_deliveries WHERE webhook_id=${id} AND next_attempt_ms IS NULL
        ORDER BY seq DESC LIMIT 50`;

        return { deliveries };
      }),
    );
  }

  /** Only the privileged, local owner RPC can administer subscriptions across grants. */
  async #admin(request: ui.ManageWebhooksRequest, signal: AbortSignal) {
    const { action, webhookId } = request;

    if (action !== "create" && action !== "list" && !Schema.is(byWebhook)({ webhookId }))
      throw new ToolInputError("Choose a webhook and try again.");

    switch (action) {
      case "list":
        return this.list();
      case "delete":
        await this.delete(undefined, webhookId);

        return {};
      case "test":
        return { test: await this.test(undefined, webhookId, signal) };
      case "logs":
        return this.#logs(webhookId);
      case "rotate": {
        const secret = opaqueValue();
        const result = await this.update(undefined, { webhookId, secret }, signal);

        return { ...result, secret };
      }
    }

    const data = toJson(ui.ManageWebhooksRequestSchema, request);

    if (!isJsonObject(data)) throw new ToolInputError("Check the webhook settings.");
    const { action: _action, ...fields } = data;
    const args = { ...fields, ...(request.expiresAt === "" && { expiresAt: null }) };

    if (action === "create") {
      const input = parseCreate(args);

      if (Option.isSome(input)) return this.create(undefined, input.value, signal);
    }

    if (action === "update") {
      const input = parseUpdate(args);

      if (Option.isSome(input)) return this.update(undefined, input.value, signal);
    }

    throw new ToolInputError("Check the webhook name, URL, events and filters.");
  }

  async manage(request: ui.ManageWebhooksRequest, signal: AbortSignal) {
    try {
      const result = await this.#admin(request, signal);

      return fromJsonString(ui.ManageWebhooksResponseSchema, JSON.stringify(result));
    } catch (error) {
      if (error instanceof ToolInputError) throw new ConnectError(error.message, Code.InvalidArgument);
      throw new ConnectError("Could not manage webhooks.", Code.Internal);
    }
  }
}
