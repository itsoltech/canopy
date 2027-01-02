// Keep the public ui.Quote API stable while sharing its schema with bot conversations.
export * from "./gen/canopy/ui/v1/gateway_pb.ts";

export * from "./gen/canopy/ui/v1/agent_environment_pb.ts";

export * from "./gen/canopy/ui/v1/quotes_pb.ts";

export * from "./gen/canopy/ui/v1/mobile_pb.ts";

export * from "./gen/canopy/ui/v1/computers_pb.ts";

export * from "./gen/canopy/ui/v1/network_pb.ts";

export * from "./gen/canopy/ui/v1/external_mcp_pb.ts";

export * from "./gen/canopy/ui/v1/webhooks_pb.ts";

export * from "./gen/canopy/ui/v1/desktop_pb.ts";

export * from "./gen/canopy/ui/v1/cli_import_pb.ts";

export * from "./gen/canopy/ui/v1/attachments_pb.ts";

export * from "./gen/canopy/ui/v1/workspace_copy_pb.ts";

export * from "./gen/canopy/ui/v1/thread_transfer_pb.ts";

export * from "./gen/canopy/ui/v1/diagnostics_pb.ts";

export * from "./gen/canopy/ui/v1/composer_drafts_pb.ts";

export * from "./gen/canopy/ui/v1/bot_channels_pb.ts";

export * from "./gen/canopy/ui/v1/bot_rooms_pb.ts";

export * from "./gen/canopy/ui/v1/usage_pb.ts";

export * from "./gen/canopy/ui/v1/memory_pb.ts";

export * from "./gen/canopy/ui/v1/memory_reflection_pb.ts";

export * from "./gen/canopy/ui/v1/project_agent_roles_pb.ts";

export * from "./gen/canopy/ui/v1/automations_pb.ts";

export * from "./gen/canopy/ui/v1/domain_services_pb.ts";

export { DOMAIN_SERVICES, gatewayMethodOf, type DomainService } from "./ui-services.ts";

export * from "./gen/canopy/ui/v1/worker_pools_pb.ts";
