import { isMessage, type Message } from "@bufbuild/protobuf";
import { connectors, github, ui } from "@canopy/contracts";
import { OWNER_ISSUE_LIST_V2_CAPABILITY, PROJECT_PR_LIST_V2_CAPABILITY } from "@canopy/domain/computers";

export const DIAGNOSTICS_LOGS = "diagnostics_logs_v1";
export const DIAGNOSTICS_TRACE = "diagnostics_trace_v1";
export const PREVIEW_LINK = "preview_link_v1";
export const AGENT_PREVIEW_CLIENT_ACK = "agent_preview_client_ack_v1";

/** Local accounting snapshots over authenticated direct links. */
export const USAGE_STATS = "usage_stats_v1";

export const LINKED_BOT_DESKTOP = "bot_desktop_consent_v1";
export const LINKED_DESKTOP_REVISION = "bot_desktop_grant_revision_v1";
export const LINKED_DESKTOP_MCP = "linked_desktop_mcp_v1";
export const LINKED_BOT_AUTOMATION = "bot_automation_grant_revision_v1";
export const LINKED_DESKTOP_REPORT = "bot_desktop_scratch_report_v1";
export const LINKED_BOT_PERMISSION = "bot_turn_permission_v1";

export const LINKED_BOT_CAPABILITIES = [
  LINKED_BOT_PERMISSION,
  LINKED_BOT_DESKTOP,
  LINKED_DESKTOP_REPORT,
  LINKED_DESKTOP_REVISION,
  LINKED_DESKTOP_MCP,
  LINKED_BOT_AUTOMATION,
];

export function automationGrantFeature(request: Message) {
  if (isMessage(request, ui.GetOverviewRequestSchema) && request.botAutomation) return LINKED_BOT_AUTOMATION;

  if (!isMessage(request, ui.RunAgentToolRequestSchema)) return;

  if (request.expectedBotGrantRevision) return LINKED_BOT_AUTOMATION;

  if (request.useDesktopMcp || request.operation?.desktopMcp) return LINKED_DESKTOP_MCP;

  return request.expectedDesktopGrantRevision ? LINKED_DESKTOP_REVISION : undefined;
}

/** Negotiate the grant revision on the very same connection as the extended Desktop call. */
export function supportsAutomationGrant(feature: string, capabilities: ReadonlySet<string> | undefined) {
  return Boolean(
    capabilities?.has(feature) && (feature !== LINKED_DESKTOP_MCP || capabilities.has(LINKED_DESKTOP_REVISION)),
  );
}

export const BOT_MASCOT_GENERATION = "bot_mascot_generation_v1";

export const BOT_THREAD_ACCESS = "bot_thread_access_v1";

/** A thread-panel write changes the thread's project grant. */
export const PROJECT_CONNECTOR_ACCESS = "project_connector_access_v1";

export {
  GITHUB_AGENT_ACCESS,
  OWNER_ISSUE_LIST_CAPABILITY,
  OWNER_ISSUE_LIST_V2_CAPABILITY,
  PROJECT_PR_LIST_CAPABILITY,
  PROJECT_PR_LIST_V2_CAPABILITY,
} from "@canopy/domain/computers";

const activeFilter = (value: string) => value !== "" && value !== "all";

export function moduleListV2Capability(request: Message) {
  if (
    isMessage(request, github.ListProjectPullRequestsRequestSchema) &&
    (activeFilter(request.involvement) ||
      activeFilter(request.reviewStatus) ||
      activeFilter(request.checksStatus) ||
      request.linkedOnly ||
      request.repository ||
      request.refresh ||
      request.refreshSourceIds.length)
  )
    return PROJECT_PR_LIST_V2_CAPABILITY;

  if (
    isMessage(request, connectors.ListIssuesRequestSchema) &&
    (activeFilter(request.author) ||
      activeFilter(request.provider) ||
      request.repository ||
      request.refresh ||
      request.refreshSourceIds.length)
  )
    return OWNER_ISSUE_LIST_V2_CAPABILITY;

  return undefined;
}

export const ISSUE_SEARCH = "issue_search_v1";

/** This gateway classifies bot and thread callers before dispatch and checks the origin on forwarded calls. */
export const AGENT_MEMORY_AUDIENCE = "agent_memory_audience_v1";
export const AGENT_START_THREAD = "agent_start_thread_v1";

/** A live hello also tells subscribers when to suspend their history stream. */
export const MIRROR_PAUSED = {
  threads: "thread_mirror_paused",
  bots: "bot_mirror_paused",
} as const;

export const LINKED_DRAFT_SANDBOX_SNAPSHOT = "gateway_draft_sandbox_snapshot_v1";
export const LINKED_SANDBOX_PROFILES = "gateway_sandbox_profiles_v1";
export const LINKED_SCHEDULE_SANDBOX_PROFILES = "gateway_schedule_sandbox_profiles_v1";

/** Agent role requests may address the home project without a worker or thread. */
export const PROJECT_ROLE_CATALOG = "project_role_catalog_v1";

export const QUESTION_ATTACHMENTS = "question_attachments_v1";
export const QUEUED_PROMPT_EDIT = "queued_prompt_edit_v1";

export const TARGETED_INTERRUPT = "targeted_interrupt_v1";
export const TARGETED_BOT_INTERRUPT = "targeted_bot_interrupt_v1";

export const PROMPT_CAPABILITIES = [
  QUEUED_PROMPT_EDIT,
  QUESTION_ATTACHMENTS,
  TARGETED_INTERRUPT,
  TARGETED_BOT_INTERRUPT,
];
