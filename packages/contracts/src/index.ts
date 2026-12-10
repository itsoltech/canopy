// Single entry point for the gateway <-> worker contract.
// Generated code lives in ./gen (do not edit, run `bun run gen`).
export * from "./gen/canopy/worker/v1/worker_link_pb.ts";

export * from "./gen/canopy/worker/v1/agent_environment_pb.ts";

export * from "./gen/canopy/worker/v1/agent_tools_pb.ts";

export * from "./gen/canopy/worker/v1/device_artifacts_pb.ts";

export * from "./gen/canopy/worker/v1/cli_import_pb.ts";

export * from "./gen/canopy/worker/v1/workspace_copy_pb.ts";

export * from "./gen/canopy/worker/v1/thread_transfer_pb.ts";

export * from "./gen/canopy/worker/v1/thread_directory_pb.ts";

export * from "./gen/canopy/worker/v1/thread_diff_pb.ts";

export * from "./gen/canopy/worker/v1/thread_highlight_pb.ts";

export * from "./gen/canopy/worker/v1/thread_watch_pb.ts";

export * from "./gen/canopy/worker/v1/project_agent_roles_pb.ts";

// UI API (gateway <-> browser). Namespaced to keep worker and UI names apart (Thread, Worker, ...).
export * as ui from "./ui.ts";

export * as bots from "./gen/canopy/ui/v1/bots_pb.ts";

export * as connectors from "./gen/canopy/ui/v1/connectors_pb.ts";

export type {
  IssueListItem,
  IssueListSource,
  IssueSourceStatus,
  IssueWorkspaceMatch,
  ListIssuesRequest,
  ListIssuesResponse,
} from "./gen/canopy/ui/v1/connectors_pb.ts";

export * as github from "./gen/canopy/ui/v1/github_pb.ts";

export * as moduleLists from "./gen/canopy/ui/v1/module_lists_pb.ts";

export * as update from "./gen/canopy/update/v1/update_pb.ts";

export * as computerLink from "./gen/canopy/link/v1/link_pb.ts";

/** Public FailedPrecondition message recognized by clients while owner acknowledgment is pending. */
export const SERVER_SQLITE_MIGRATION_REQUIRED = "Server SQLite migration acknowledgment required";

export { workerFrameBytes, gatewayFrameBytes } from "./frame-bytes.ts";
