import { createHash } from "node:crypto";
import { sharedHistoryCursor } from "../bots/shared-history-cursor.ts";
import { ownerContextKey } from "../bots/conversation-access-key.ts";
import { botApprovalContext } from "../bots/approval-context.ts";
import { SLACK_POST_ACTION } from "../connectors/slack-post-tool.ts";
import type { ModelInput, BotTurn } from "../bots/types.ts";
import { externalInstructions } from "../bots/external-instructions.ts";
import type { ConversationContext } from "../messengers/types.ts";
import { canonicalJson } from "../store/instance-config.ts";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");

function connectorBindings(tools: ModelInput["tools"], accounts: Record<string, string>) {
  const names = new Set<string>();
  const fingerprints = new Map<string, string>();

  for (const {
    name,
    source,
    serverId,
    serverName,
    remoteName,
    description,
    parameters,
    repositoryAccessRevision,
    readOnly,
    dangerous,
  } of tools) {
    // The harness and gateway dispatch by name, so a duplicate has no unambiguous binding.
    if (names.has(name)) return undefined;
    names.add(name);

    if (source !== "mcp") continue;

    // The catalog can refresh during assembly. Require every offered connector in the access snapshot.
    if (!serverId || !remoteName || !Object.hasOwn(accounts, serverId)) return undefined;

    const fingerprint = digest(
      canonicalJson({
        serverId,
        serverName: serverName ?? "",
        remoteName,
        description,
        parameters,
        repositoryAccessRevision: repositoryAccessRevision ?? "",
        readOnly: readOnly === true,
        dangerous: dangerous === true,
      }),
    );

    fingerprints.set(name, `${serverId}/${fingerprint}`);
  }

  return Object.fromEntries(fingerprints);
}

export function botConversationSession(
  input: ModelInput,
  turn: BotTurn,
  conversation: ConversationContext | undefined,
  operationKey = "",
) {
  const { configuration } = input;

  const settings = {
    ...(input.historyGeneration && { historyGeneration: input.historyGeneration }),
    name: configuration.name,
    instructions: configuration.instructions,
    approvalPolicy: configuration.approvalPolicy,
    // A verified and an unverified input can reach the same channel while the grant stays enabled.
    ...(configuration.trustedRunPermissions && { outsideRequestOwnerAccess: input.ownerAccess === true }),
    approvalInstructions: botApprovalContext(configuration),
    webAccess: configuration.webAccess ?? true,
    files: configuration.files ?? true,
  };

  if (turn.handoff_configuration)
    return { configurationKey: `history:${sharedHistoryCursor(input.messages, turn.id).parentCursor}` };

  const access = input.conversationAccess;
  const ownerKey = input.ownerAccess ? ownerContextKey(access?.key ?? "") : "";

  if (!input.sharedConversation) {
    const configurationKey = digest(
      JSON.stringify({
        ...settings,
        slackContextKey: input.slackContextKey || undefined,
        conversationInstructions: conversation && externalInstructions(conversation, input.ownerAccess === true),
      }),
    );

    return { configurationKey: ownerKey + configurationKey };
  }

  // Keep the conservative key for workers that require an exact match.
  const catalog = input.withheldTools ? [...input.tools, ...input.withheldTools] : input.tools;

  const grants = catalog
    .filter((tool) => tool.source === "mcp" && tool.remoteName !== SLACK_POST_ACTION)
    .map(({ name, description, parameters, repositoryAccessRevision }) => ({
      name,
      description,
      parameters,
      repositoryAccessRevision,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const configurationKey = digest(JSON.stringify({ ...settings, grants, access: access?.key }));
  const connectorToolFingerprints = access && connectorBindings(catalog, access.connectorFingerprints);

  const continuity =
    access && connectorToolFingerprints
      ? {
          continuityKey: digest(
            JSON.stringify({
              ...settings,
              access: access.nonConnectorKey,
              threadPermission: configuration.threadPermission,
              serviceTier: configuration.serviceTier,
            }),
          ),
          connectorFingerprints: access.connectorFingerprints,
          connectorToolFingerprints,
        }
      : undefined;

  return {
    // Older workers don't know about a shared native transcript. Their source-scoped session
    // must rebuild on every turn, including when a source becomes unavailable between turns.
    configurationKey: (ownerKey ? ownerKey + turn.id : `${turn.id}/${access?.key}`) + operationKey,
    sharedSession: {
      configurationKey,
      browserReport: !!input.browserReport,
      ...sharedHistoryCursor(input.messages, turn.id),
      sourceScopedContext: !!input.withheldTools || !!input.sourceScopedContext,
      ...continuity,
    },
  };
}
