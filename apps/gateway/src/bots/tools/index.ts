import { batchTools } from "./connector-batch.ts";
import { reviewRequests } from "./pending-requests.ts";
import { vaultTools } from "./vault.ts";
import { receiptTools } from "./receipts.ts";
import { connectorTools } from "./connectors.ts";
import { projectTools } from "./projects.ts";
import { workerTools } from "./workers.ts";
import { providerTools } from "./providers.ts";
import { threadTools } from "./threads.ts";
import { archiveThreads } from "./archive-threads.ts";
import { scheduleTools } from "./schedules.ts";
import { settingsTools } from "./settings.ts";
import { createBotGroup } from "./create-bot-group.ts";
import { createBotTool } from "./create-bot.ts";
import { reactToMessage } from "./reactions.ts";
import { createSkillTools } from "./skills.ts";
import { routineTools } from "./routines.ts";
import { triggerTools } from "./triggers.ts";
import { attachmentTools } from "./attachments.ts";
import { workspaceTools } from "./workspace.ts";
import { outgoingFileTools } from "./outgoing-files.ts";
import { messengerTools } from "./messengers.ts";
import { canopyReleaseVersions } from "./release-notes.ts";
import { accountPreferenceTools } from "./account-preferences.ts";
import { canopySettingsGuide } from "./settings-guide.ts";
import { proposeCanopyTheme } from "./theme-proposal.ts";
import { proposePlugin } from "./plugin-proposal.ts";
import { readConversationHistoryTool } from "./conversation-history.ts";

import { readBotOperationTool } from "./read-operation.ts";

const skills = createSkillTools();
export const skillToolAvailable = skills.available;

/** Grouped in the model's catalogue; a single allowlisted descriptor owns dispatch and status. */
export const areaTools = [
  readConversationHistoryTool,
  readBotOperationTool,
  ...attachmentTools,
  ...workspaceTools,
  ...outgoingFileTools,
  ...projectTools,
  ...workerTools,
  ...providerTools,
  ...threadTools,
  archiveThreads,
  canopyReleaseVersions,
  canopySettingsGuide,
  ...accountPreferenceTools,
  proposeCanopyTheme,
  proposePlugin,
  ...scheduleTools,
  ...settingsTools,
  createBotTool,
  ...connectorTools,
  ...batchTools,
  ...vaultTools,
  ...receiptTools,
  reviewRequests,
  createBotGroup,
  reactToMessage,
  ...skills.tools,
  ...routineTools,
  ...triggerTools,
  ...messengerTools,
];

export const areaTool = new Map(areaTools.map((t) => [t.spec.name, t]));
