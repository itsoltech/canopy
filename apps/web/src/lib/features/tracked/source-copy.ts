/** What a notice group is about; it picks the group's icon and keeps unlike causes apart. */
export type NoticeKind =
  | "access"
  | "reconnect"
  | "computer"
  | "unreachable"
  | "rate_limit"
  | "reading"
  | "partial"
  | "filter"
  | "unsupported"
  | "refresh_failed";

/** Who acts next: the owner (`action`), Canopy on its own (`waiting`), nobody (`info`). Also the panel's order. */
export type NoticeSeverity = "action" | "waiting" | "info";

/** The fixes a diagnostic can name (`ModuleSourceDiagnostic.action`); anything else falls back to the reason's own. */
export const ACTION_CODES = [
  "retry",
  "narrow_scope",
  "connect_github",
  "reconnect_connector",
  "select_account",
  "manage_installation",
  "install_app",
  "authorize_sso",
  "open_repository",
  "open_projects",
  "review_tools",
  "remove_filter",
  "update_computer",
] as const;

export type ActionCode = (typeof ACTION_CODES)[number];

export const isActionCode = (value: string): value is ActionCode => ACTION_CODES.some((code) => code === value);

export interface Noun {
  one: string;
  many: string;
}

/** How much of a source the list still shows: nothing, some rows, or rows of an earlier read. */
export type Shown = "none" | "part" | "stale";

/** What the text of one group is built from. */
export interface CopySubject {
  /** How many things the title counts; 1 names `label` instead. */
  count: number;
  /** The one member's name. */
  label: string;
  /** What `count` counts (`repositories`). */
  noun: Noun;
  /** What the list holds, in the plural (`pull requests`). */
  items: string;
  /** The service the members read (`GitHub`). */
  service: string;
  shown: Shown;
  /** The filters a member can't apply, already named and quoted; empty when the gateway named none. */
  filters: readonly string[];
  /** How many units were left out, when the gateway knows. */
  omitted: number;
  /** The row details a list can miss (`Checks and reviews`). */
  details: string;
  /** What to do instead when a member can't be listed at all. */
  hint: string;
}

export interface ReasonCopy {
  kind: NoticeKind;
  severity: NoticeSeverity;
  title: (subject: CopySubject) => string;
  /** One sentence under the title; without it a lone member's own detail shows. */
  body?: (subject: CopySubject) => string | undefined;
  /** The fix when the gateway names none. */
  action?: ActionCode;
  /** The link's words for this reason, when the action's usual ones don't fit. */
  actionLabel?: string;
  /** With rows of the source still shown the group only says the list is incomplete (`partial`, `info`). */
  soft?: boolean;
  /** Worth a line in the panel, not a count in the status bar. */
  quiet?: boolean;
}

const one = (subject: CopySubject) => subject.count === 1;
const who = (subject: CopySubject) => (one(subject) ? subject.label : `${subject.count} ${subject.noun.many}`);
const verb = (subject: CopySubject, single: string, plural: string) => (one(subject) ? single : plural);
const its = (subject: CopySubject) => verb(subject, "its", "their");
const it = (subject: CopySubject) => verb(subject, "it", "them");

/** A source Canopy read nothing from, only part of, or keeps an earlier list of. */
function readTitle(subject: CopySubject): string {
  if (subject.shown === "part") return `${who(subject)} ${verb(subject, "is", "are")} listed in part`;

  if (subject.shown === "stale") return `${who(subject)} may be out of date`;

  return `Couldn't read ${who(subject)}`;
}

const transient = (body: (subject: CopySubject) => string, action: ActionCode = "retry"): ReasonCopy => ({
  kind: "unreachable",
  severity: "action",
  soft: true,
  title: readTitle,
  body,
  action,
});

const partTitle = (subject: CopySubject) => `${who(subject)} ${verb(subject, "is", "are")} listed in part`;

const limit = (unit: (subject: CopySubject) => string): ReasonCopy => ({
  kind: "partial",
  severity: "info",
  title: (subject) => `Too many ${unit(subject)} to read at once`,
  body: (subject) =>
    subject.omitted ? `Canopy left ${subject.omitted} out.` : "Canopy reads a limited number at once.",
  action: "narrow_scope",
});

const hidden = (subject: CopySubject, why: string) =>
  `${verb(subject, "Its", "Their")} ${subject.items} are hidden while ${why}.`;

const notInstalled: ReasonCopy = {
  kind: "access",
  severity: "action",
  title: (subject) => `The GitHub App isn't installed on ${who(subject)}`,
  body: (subject) => `Install it there to list ${its(subject)} ${subject.items}.`,
  action: "install_app",
};

const noAccount: ReasonCopy = {
  kind: "access",
  severity: "action",
  title: (subject) => `${who(subject)} ${verb(subject, "has", "have")} no ${subject.service} account`,
  body: (subject) => `Connect or choose an account to list ${its(subject)} ${subject.items}.`,
  action: "select_account",
};

const reconnect: ReasonCopy = {
  kind: "reconnect",
  severity: "action",
  title: (subject) => `Reconnect ${who(subject)}`,
  body: (subject) => `${verb(subject, "Its", "Their")} sign-in expired or lost access.`,
  action: "reconnect_connector",
};

const rateLimited: ReasonCopy = {
  kind: "rate_limit",
  severity: "waiting",
  title: (subject) => `${subject.service} limited requests for ${who(subject)}`,
  body: () => "Canopy tries again on its own.",
};

const filterUnsupported: ReasonCopy = {
  kind: "filter",
  severity: "info",
  title: (subject) =>
    `${who(subject)} can't apply ${subject.filters.length === 1 ? subject.filters[0] : "these filters"}`,
  body: (subject) => hidden(subject, subject.filters.length === 1 ? "this filter is on" : "these filters are on"),
  action: "remove_filter",
};

/** Copy by `ModuleSourceDiagnostic.reason`. Every reason of the contract has an entry. */
export const REASONS = {
  repository_not_installed: notInstalled,
  repository_not_selected: {
    kind: "access",
    severity: "action",
    title: (subject) => `The GitHub App can't see ${who(subject)}`,
    body: (subject) => `Add ${it(subject)} to the app's repository access on GitHub.`,
    action: "manage_installation",
  },
  installation_suspended: {
    kind: "access",
    severity: "action",
    title: (subject) => `The GitHub App is suspended for ${who(subject)}`,
    body: (subject) => `Resume it on GitHub to list ${its(subject)} ${subject.items}.`,
    action: "manage_installation",
    actionLabel: "Open GitHub",
  },
  account_selection_required: noAccount,
  account_disconnected: {
    kind: "access",
    severity: "action",
    title: (subject) => `${who(subject)} ${verb(subject, "is", "are")} not connected to ${subject.service}`,
    body: (subject) => `Connect an account to list ${its(subject)} ${subject.items}.`,
    action: "connect_github",
  },
  sso_required: {
    kind: "access",
    severity: "action",
    title: (subject) => `${who(subject)} ${verb(subject, "needs", "need")} single sign-on`,
    body: () => "Authorize your GitHub account for the organization on GitHub.",
    action: "authorize_sso",
  },
  permission_denied: {
    kind: "access",
    severity: "action",
    title: (subject) => `${subject.service} denied access to ${who(subject)}`,
    body: (subject) => `Check that your account can read ${it(subject)}, then retry.`,
    action: "retry",
  },
  repository_not_found_or_inaccessible: {
    kind: "access",
    severity: "action",
    title: (subject) => `${who(subject)} ${verb(subject, "wasn't", "weren't")} found on ${subject.service}`,
    body: (subject) =>
      one(subject)
        ? "It may be renamed, deleted or private. Check the project's Git origin."
        : "They may be renamed, deleted or private. Check each project's Git origin.",
    action: "open_projects",
  },
  repository_identity_changed: {
    kind: "access",
    severity: "action",
    title: (subject) => `${who(subject)} changed on ${subject.service}`,
    body: (subject) =>
      one(subject)
        ? "It was renamed or replaced. Check the project's Git origin."
        : "They were renamed or replaced. Check each project's Git origin.",
    action: "open_projects",
  },
  reconnect_required: reconnect,
  scope_missing: {
    kind: "reconnect",
    severity: "action",
    title: (subject) => `${who(subject)} can't read ${subject.items}`,
    body: (subject) => `Reconnect ${it(subject)} and allow access to ${subject.items}.`,
    action: "reconnect_connector",
  },
  catalogue_unverified: {
    kind: "reconnect",
    severity: "action",
    title: (subject) => `Canopy hasn't checked the tools of ${who(subject)}`,
    body: (subject) => `Review them so Canopy can list ${its(subject)} ${subject.items}.`,
    action: "review_tools",
  },
  catalogue_refreshing: {
    kind: "reading",
    severity: "waiting",
    title: (subject) => `Still reading the tools of ${who(subject)}`,
    body: () => "The list updates when Canopy finishes.",
  },
  tool_unavailable: {
    kind: "unsupported",
    severity: "info",
    title: (subject) => `Canopy can't list ${subject.items} from ${who(subject)}`,
    body: (subject) => `${verb(subject, "It offers", "They offer")} no tool that lists ${subject.items}.`,
  },
  deadline_exceeded: transient((subject) => `${subject.service} took too long to answer.`),
  capacity_busy: transient(() => "Canopy is reading many lists at once."),
  upstream_unavailable: transient((subject) => `Canopy couldn't reach ${subject.service}.`),
  invalid_response: transient((subject) => `${subject.service} sent an answer Canopy couldn't read.`),
  response_too_large: transient(
    (subject) => `${subject.service} sent more than Canopy can read at once.`,
    "narrow_scope",
  ),
  pagination_incomplete: transient((subject) => `${subject.service} didn't return every page.`),
  search_incomplete: transient((subject) => `${subject.service} returned only some of the matches.`),
  multiple_failures: transient(() => "Canopy found more problems than it can list. Fix these first, then retry."),
  rate_limited: rateLimited,
  page_limit: {
    kind: "partial",
    severity: "info",
    title: partTitle,
    body: (subject) => `Canopy shows ${its(subject)} most recently updated ${subject.items}.`,
    action: "narrow_scope",
  },
  row_limit: {
    kind: "partial",
    severity: "info",
    title: partTitle,
    body: () => "The list reached its size limit.",
    action: "narrow_scope",
  },
  source_limit: limit((subject) => subject.noun.many),
  repository_limit: limit(() => "repositories"),
  site_limit: limit((subject) => `${subject.service} sites`),
  project_limit: limit((subject) => `${subject.service} projects`),
  metadata_unavailable: {
    kind: "partial",
    severity: "info",
    title: (subject) => `${subject.details} are missing for ${who(subject)}`,
    body: (subject) => `${subject.service} didn't return them.`,
    action: "retry",
  },
  filter_unsupported: filterUnsupported,
  viewer_unknown: {
    kind: "filter",
    severity: "info",
    title: (subject) => `${who(subject)} can't tell which ${subject.items} are yours`,
    body: (subject) => hidden(subject, "a filter needs your account"),
    action: "remove_filter",
  },
  issues_disabled: {
    kind: "unsupported",
    severity: "info",
    quiet: true,
    title: (subject) => `Issues are turned off for ${who(subject)}`,
    body: (subject) => `Turn them on in ${verb(subject, "the repository's", "each repository's")} settings on GitHub.`,
  },
} satisfies Record<string, ReasonCopy>;

/** A source that gave no rows and no reason this client knows. */
export const unavailable: ReasonCopy = { kind: "unreachable", severity: "action", title: readTitle, action: "retry" };

/** Copy by `ModuleSourceState.state`, for a gateway that sends no reason or one this client does not know. */
export const STATES = {
  installation_required: notInstalled,
  account_required: noAccount,
  reconnect_required: reconnect,
  rate_limited: rateLimited,
  unsupported_filter: filterUnsupported,
  refreshing: {
    kind: "reading",
    severity: "waiting",
    title: (subject) => `Still reading ${who(subject)}`,
    body: (subject) => `The list updates when ${verb(subject, "it finishes", "they finish")}.`,
  },
  partial: { kind: "partial", severity: "info", title: partTitle, action: "narrow_scope" },
  unsupported: {
    kind: "unsupported",
    severity: "info",
    title: (subject) => `Canopy can't list ${subject.items} from ${who(subject)}`,
    body: (subject) => subject.hint || undefined,
  },
  unavailable,
} satisfies Record<string, ReasonCopy>;

const reasons = new Map<string, ReasonCopy>(Object.entries(REASONS));
const states = new Map<string, ReasonCopy>(Object.entries(STATES));

/** The copy for a diagnostic's reason; none for a reason this client does not know. */
export const reasonCopy = (reason: string): ReasonCopy | undefined => reasons.get(reason);

/** The copy for a source's state alone; a state this client does not know reads as unavailable. */
export const stateCopy = (state: string): ReasonCopy => states.get(state) ?? unavailable;

/** Copy by a linked computer's state. */
export const HOMES: Readonly<Record<"offline" | "unsupported" | "unavailable", ReasonCopy>> = {
  offline: {
    kind: "computer",
    severity: "waiting",
    title: (subject) => `${who(subject)} ${verb(subject, "is", "are")} offline`,
    body: (subject) =>
      one(subject)
        ? `Its ${subject.items} show again when it reconnects.`
        : `Their ${subject.items} show again when they reconnect.`,
  },
  unsupported: {
    kind: "computer",
    severity: "action",
    title: (subject) => `${who(subject)} ${verb(subject, "needs", "need")} a Canopy update`,
    body: (subject) =>
      one(subject)
        ? `Update Canopy on that computer to list its ${subject.items}.`
        : `Update Canopy on those computers to list their ${subject.items}.`,
  },
  unavailable: {
    kind: "computer",
    severity: "action",
    title: (subject) => `Couldn't reach ${who(subject)}`,
    body: (subject) => `Check that ${verb(subject, "it is", "they are")} on, then retry.`,
    action: "retry",
  },
};

export const REFRESH_FAILED: ReasonCopy = {
  kind: "refresh_failed",
  severity: "action",
  title: () => "Couldn't refresh the list",
  body: () => "Canopy shows the last list it read. Check the connection, then retry.",
  action: "retry",
};

export const COMPUTER: Noun = { one: "computer", many: "computers" };

export type LinkCode = Exclude<ActionCode, "retry" | "narrow_scope" | "remove_filter" | "update_computer">;

/** Where a link falls back to without an address from the gateway: the source's own access page, or a fixed path. */
export type LinkTarget = "manage" | "/projects" | "/connectors/github";

export interface LinkCopy {
  /** The words on a link to the address the gateway sent. */
  label: string;
  /** The link inside Canopy when the gateway sent none; without it the group has no link. */
  fallback?: { label: string; to: LinkTarget };
  /** For a source on a linked computer: where to do it instead of following a link here. */
  remote?: (subject: CopySubject, computer: string) => string;
}

export const LINKS: Readonly<Record<LinkCode, LinkCopy>> = {
  install_app: {
    label: "Install app",
    fallback: { label: "Manage access", to: "manage" },
    remote: (_subject, computer) => `Install it in Canopy on ${computer}.`,
  },
  manage_installation: {
    label: "Grant access",
    fallback: { label: "Manage access", to: "manage" },
    remote: (_subject, computer) => `Grant access in Canopy on ${computer}.`,
  },
  select_account: {
    label: "Choose account",
    fallback: { label: "Choose account", to: "manage" },
    remote: (_subject, computer) => `Choose one in Canopy on ${computer}.`,
  },
  connect_github: {
    label: "Connect GitHub",
    fallback: { label: "Connect GitHub", to: "/connectors/github" },
    remote: (_subject, computer) => `Connect one in Canopy on ${computer}.`,
  },
  reconnect_connector: {
    label: "Reconnect",
    fallback: { label: "Open Connectors", to: "manage" },
    remote: (subject, computer) => `Reconnect ${it(subject)} in Canopy on ${computer}.`,
  },
  review_tools: {
    label: "Review tools",
    fallback: { label: "Review tools", to: "manage" },
    remote: (_subject, computer) => `Review them in Canopy on ${computer}.`,
  },
  authorize_sso: { label: "Authorize on GitHub" },
  open_repository: { label: "Open on GitHub" },
  open_projects: { label: "Open projects", fallback: { label: "Open projects", to: "/projects" } },
};

/** `1 needs attention`, `3 waiting to retry`: the status bar's words after its count, by the top severity. */
export const SEVERITY_TEXT: Readonly<Record<NoticeSeverity, Noun>> = {
  action: { one: "needs attention", many: "need attention" },
  waiting: { one: "waiting to retry", many: "waiting to retry" },
  info: { one: "listed in part", many: "listed in part" },
};
