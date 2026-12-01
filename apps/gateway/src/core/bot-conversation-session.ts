import { createHash } from "node:crypto";
import { sharedHistoryCursor } from "../bots/shared-history-cursor.ts";
import { botApprovalContext } from "../bots/approval-context.ts";
import { SLACK_POST_ACTION } from "../connectors/slack-post-tool.ts";
import type { ModelInput, BotTurn } from "../bots/types.ts";
import { externalInstructions } from "../bots/external-instructions.ts";
import type { ConversationContext } from "../messengers/types.ts";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");

export function botConversationSession(
  input: ModelInput,
  turn: BotTurn,
  conversation: ConversationContext | undefined,
) {
  const { configuration } = input;

  const settings = {
    ...(input.historyGeneration && { historyGeneration: input.historyGeneration }),
    name: configuration.name,
    instructions: configuration.instructions,
    approvalPolicy: configuration.approvalPolicy,
    approvalInstructions: botApprovalContext(configuration),
    webAccess: configuration.webAccess ?? true,
    files: configuration.files ?? true,
  };

  if (turn.handoff_configuration)
    return { configurationKey: `history:${sharedHistoryCursor(input.messages, turn.id).parentCursor}` };

  if (!input.sharedConversation)
    return {
      configurationKey: digest(
        JSON.stringify({
          ...settings,
          slackContextKey: input.slackContextKey || undefined,
          conversationInstructions: conversation && externalInstructions(conversation),
        }),
      ),
    };

  // Each provider receives the current MCP endpoint/catalog and instructions when it opens or resumes.
  // A grant change rebuilds the native transcript, which can contain results of now-revoked tools.
  const grants = input.tools
    .filter((tool) => tool.source === "mcp" && tool.remoteName !== SLACK_POST_ACTION)
    .map(({ name, description, parameters, repositoryAccessRevision }) => ({
      name,
      description,
      parameters,
      repositoryAccessRevision,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const configurationKey = digest(JSON.stringify({ ...settings, grants, access: input.conversationAccessKey }));

  return {
    // Older workers don't know about a shared native transcript. Their source-scoped session
    // must rebuild on every turn, including when a source becomes unavailable between turns.
    configurationKey: `${turn.id}/${input.conversationAccessKey}`,
    sharedSession: {
      configurationKey,
      ...sharedHistoryCursor(input.messages, turn.id),
      sourceScopedContext: input.sourceScopedContext ?? false,
    },
  };
}
