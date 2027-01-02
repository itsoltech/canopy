export interface RendererDestination {
  readonly legacyHref?: `/settings/${string}`;
  readonly legacyLabel?: string;
  readonly href: `/${string}`;
  readonly label: string;
  readonly path: readonly string[];
  readonly keywords: string;
  readonly methods: readonly string[];
  readonly conditions: readonly string[];
  readonly scope: string;
}

/** Destinations outside Settings in web and desktop, with former Settings routes where applicable. */
export const rendererDestinationByName = {
  projects: {
    legacyHref: "/settings/projects",
    href: "/projects",
    label: "Projects",
    path: ["Projects"],
    keywords:
      "project workspace directory threads workspaces project details secrets logins credentials test account password one-time code api keys tokens thread defaults notify agent pull requests",
    methods: ["GetOverview", "CreateProject"],
    conditions: ["The connected gateway must support Projects."],
    scope: "Manage projects, their workspaces and project settings.",
  },
  connectors: {
    legacyHref: "/settings/connectors",
    href: "/connectors",
    label: "Connectors",
    path: ["Connectors"],
    keywords:
      "slack outlook microsoft notion linear google atlassian custom mcp server oauth accounts integrations access authentication endpoint url token secret headers client secret scopes tool accounts slack bots",
    methods: ["ListConnectors", "SaveConnectorAccount"],
    conditions: ["The connected gateway must support Connectors."],
    scope: "Manage connector accounts and their access to Canopy projects and bots.",
  },
  github: {
    legacyHref: "/settings/github",
    href: "/connectors/github",
    label: "GitHub",
    path: ["Connectors", "GitHub"],
    keywords:
      "github account device code app installations repositories personal access token connect connected accounts and access agent projects bots allow changes pull requests issues advanced connections mcp",
    methods: ["ListGitHubAccounts", "BeginGitHubDeviceAuth"],
    conditions: ["The connected gateway must support GitHub."],
    scope: "Manage GitHub accounts and the repositories agents and bots can access.",
  },
  mcpServer: {
    legacyHref: "/settings/mcp-server",
    href: "/connectors/mcp-server",
    label: "MCP server",
    path: ["Connectors", "MCP server"],
    keywords: "external apps oauth approval authorization requests revoke access listener origin port endpoint",
    methods: ["GetExternalMcp", "UpdateExternalMcp", "ManageExternalMcpAuthorization"],
    conditions: ["The connected gateway must support MCP server."],
    scope: "Configure the selected gateway's MCP listener and manage external apps' authorizations.",
  },
  webhooks: {
    href: "/connectors/webhooks",
    label: "Webhooks",
    path: ["Connectors", "Webhooks"],
    keywords: "connections outbound http https events delivery logs filters signing hmac bearer token secret",
    methods: ["ManageWebhooks"],
    conditions: ["The connected gateway must support Webhooks."],
    scope: "Manage outbound webhooks, test receivers and review recent deliveries.",
  },
  skills: {
    legacyHref: "/settings/agent-environment",
    legacyLabel: "Agent environment",
    href: "/skills",
    label: "Skills",
    path: ["Skills"],
    keywords:
      "agent environment instructions claude.md agents.md fragments skills plugins marketplaces tags machines sync drift computers",
    methods: ["GetAgentEnvironment"],
    conditions: ["The connected gateway must support Skills."],
    scope: "Manage shared skills, agent instructions, plugins and per-computer synchronization.",
  },
} as const satisfies Record<string, RendererDestination>;

export const rendererDestinations: readonly RendererDestination[] = Object.values(rendererDestinationByName);
