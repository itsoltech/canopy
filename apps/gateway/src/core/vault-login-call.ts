import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { AgentTool, ThreadSecretDeliverySchema, type AgentToolCall } from "@canopy/contracts";
import { PROJECT_LOGINS } from "@canopy/domain/project-logins";
import { Option, Schema } from "effect";
import type { WorkerConnection } from "../worker-link/index.ts";
import { failure, ok } from "./agent-bus-context.ts";
import { coreState } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";
import { claimVaultLease } from "./automation-leases.ts";
import { browserSessionSupported } from "./browser-only.ts";

const args = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      name: Schema.String.check(Schema.isUUID()),
      origin: Schema.String.check(Schema.isMaxLength(2048)),
      authorization: Schema.String.check(Schema.isMaxLength(128)),
    }),
  ),
);

export async function leaseVaultLogin(core: GatewayCore, call: AgentToolCall, connection: WorkerConnection) {
  const refused = () => failure(call.callId, "Vault login is unavailable for this browser, site or turn.");
  const parsed = args(call.argumentsJson, { onExcessProperty: "error" });
  const { capabilities } = connection.hello;

  if (
    call.cancelled ||
    call.botId ||
    call.connectorAccountId ||
    !call.callId ||
    Option.isNone(parsed) ||
    !browserSessionSupported(capabilities) ||
    !capabilities.includes(PROJECT_LOGINS)
  )
    return refused();
  const { name, origin, authorization } = parsed.value;

  if (!origin.startsWith("https://") || URL.parse(origin)?.origin !== origin) return refused();
  const claim = claimVaultLease(core, connection, call, authorization, name);

  if (!claim) return refused();
  const { live } = claim;
  const owner = core[coreState].options.userId;
  const action = { owner, worker: connection.workerId, thread: call.threadId, turn: call.turnId, id: claim.grant };

  try {
    const delivery = create(ThreadSecretDeliverySchema, {
      requestId: call.callId,
      threadId: call.threadId,
      turnId: call.turnId,
      revision: 1,
      login: !claim.profile,
      memoryOnly: true,
      expiresAt: timestampFromDate(new Date(Date.now() + 30000)),
    });

    await connection.sendVaultLogin(
      delivery,
      async () => {
        await core.agentTools.authorizePreview(connection.workerId, AgentTool.BROWSER);

        if (!live()) throw new Error("Login authorization expired.");

        return core.bots.run((store) => store.vaultLogin(action, origin, claim.name, claim.input));
      },
      live,
    );

    return ok(call.callId, { request_id: call.callId, status: "saved" });
  } catch {
    return refused();
  }
}
