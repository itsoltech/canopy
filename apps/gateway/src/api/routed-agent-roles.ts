import type { DescMethod, Message } from "@bufbuild/protobuf";
import { MentionKind, ui, type Mention } from "@canopy/contracts";
import { PROJECT_AGENT_ROLES_CAPABILITY } from "@canopy/domain/release/protocol";
import { Code, ConnectError } from "@connectrpc/connect";
import { linkedMessage } from "../computers/remote.ts";

const includesRole = (mentions: readonly Mention[] | undefined) =>
  mentions?.some((mention) => mention.kind === MentionKind.AGENT_ROLE);

export function requireLinkedAgentRoles(capabilities: readonly string[], method: DescMethod, request: Message) {
  if (capabilities.includes(PROJECT_AGENT_ROLES_CAPABILITY)) return;
  let usesRole = false;

  switch (method.name) {
    case "CreateThread":
    case "CreateThreadWithProgress": {
      const creation = linkedMessage(ui.CreateThreadRequestSchema, request);
      usesRole = Boolean(creation.agentRole || includesRole(creation.initialMentions));
      break;
    }

    case "SendMessage":
      usesRole = Boolean(includesRole(linkedMessage(ui.SendMessageRequestSchema, request).mentions));
      break;
    case "EditQueuedTurn":
      usesRole = Boolean(includesRole(linkedMessage(ui.EditQueuedTurnRequestSchema, request).mentions));
      break;
    case "SwitchThreadProvider":
      usesRole = Boolean(includesRole(linkedMessage(ui.SwitchThreadProviderRequestSchema, request).message?.mentions));
      break;
  }

  if (usesRole)
    throw new ConnectError("Update Canopy on the linked computer to use project agent roles.", Code.FailedPrecondition);
}
