import { timestampMs, type Timestamp } from "@bufbuild/protobuf/wkt";
import { diagnosticActionUrl } from "./action-url.ts";
import {
  COMPUTER,
  HOMES,
  isActionCode,
  LINKS,
  REFRESH_FAILED,
  reasonCopy,
  stateCopy,
  type ActionCode,
  type CopySubject,
  type LinkCode,
  type NoticeKind,
  type NoticeSeverity,
  type Noun,
  type ReasonCopy,
  type Shown,
} from "./source-copy.ts";
import type { TrackedHome } from "./tracked-feed.svelte.ts";

export type { NoticeKind, NoticeSeverity } from "./source-copy.ts";

/** One cause a source reports (`ModuleSourceDiagnostic`); a gateway without the field sends none. */
export interface SourceDiagnostic {
  reason: string;
  detail: string;
  action: string;
  actionUrl: string;
  subject: string;
  unit: string;
  affectedCount?: number | undefined;
  omittedCount?: number | undefined;
  retryAt?: Timestamp | undefined;
  filters: readonly string[];
}

/** How a source answered (`ModuleSourceState`), with the fields an older gateway leaves out as optional. */
export interface SourceStatus {
  sourceId: string;
  label: string;
  state: string;
  detail: string;
  retryAt?: Timestamp | undefined;
  verifiedAt?: Timestamp | undefined;
  diagnostics?: readonly SourceDiagnostic[] | undefined;
  stale?: boolean | undefined;
  cachedAt?: Timestamp | undefined;
  refreshing?: boolean | undefined;
}

/** A source of a page: its status and name, and what differs from the module's context for it. */
export interface GroupSource {
  /** What tells this source from another of the same name (computer, account, site); its name and id by default. */
  key?: string | undefined;
  status?: SourceStatus | undefined;
  label: string;
  /** A linked computer's name: access is managed in Canopy there. */
  computer?: string | undefined;
  /** Where this source's access is managed on this gateway, when not at the module's page. */
  href?: string | undefined;
  /** The service this source reads, when the module reads several. */
  service?: string | undefined;
}

/** How a module names its list and its sources, and where the owner fixes them. */
export interface GroupContext {
  /** What the list holds, in the plural (`pull requests`). */
  items: string;
  /** What a source is (`repository`, `account`). */
  source: Noun;
  /** The service the sources read (`GitHub`). */
  service: string;
  /** Where access is managed on this gateway (`/connectors/github`). */
  manageHref: string;
  /** The filter that narrows the list to fewer sources (`Filter by project`); without it no such action shows. */
  narrow?: { label: string; dimension: string } | undefined;
  /** A filter's name by the key the gateway reports (`Assigned to me`); an unknown key reads `these filters`. */
  filterLabel?: ((key: string) => string | undefined) | undefined;
  /** The row details a source can miss (`Checks and reviews`). */
  details?: string | undefined;
  /** What to do instead when a source can't be listed at all. */
  unsupportedHint?: string | undefined;
}

export interface NoticeMember {
  key: string;
  label: string;
  detail?: string;
  retryAt?: Timestamp;
}

export type NoticeAction =
  | { kind: "link"; label: string; href: string; external?: boolean }
  /** Reads these sources again; none means the whole list. */
  | { kind: "retry"; label: string; sourceIds: readonly string[] }
  /** Opens the filter menu at this dimension. */
  | { kind: "filter"; label: string; dimension: string }
  /** Removes the filters a source can't apply; none means every filter. */
  | { kind: "clear"; label: string; keys: readonly string[] };

/** Sources or computers that need the same fix, as one notice with one action. */
export interface NoticeGroup {
  key: string;
  kind: NoticeKind;
  severity: NoticeSeverity;
  title: string;
  body?: string;
  members: readonly NoticeMember[];
  /** What the members are, for the list behind `Show repositories`. */
  noun: Noun;
  action?: NoticeAction;
  /** The earliest time a member accepts reads again. */
  retryAt?: Timestamp;
  /** Shown in the panel but not counted in the status bar. */
  quiet?: boolean;
}

const severities: readonly NoticeSeverity[] = ["action", "waiting", "info"];

/** The units of a diagnostic the title can count; any other unit counts the sources themselves. */
function countedUnit(unit: string): Noun | undefined {
  if (unit === "repositories") return { one: "repository", many: "repositories" };

  if (unit === "sites") return { one: "site", many: "sites" };

  return unit === "projects" ? { one: "project", many: "projects" } : undefined;
}

/** A group's one action, or the sentence that stands in for a link on a linked computer. */
interface Fix {
  action?: NoticeAction;
  sentence?: string;
}

interface Draft {
  copy: ReasonCopy;
  shown: Shown;
  code: ActionCode | undefined;
  url: string | undefined;
  manage: string;
  computer: string | undefined;
  service: string;
  /** The filters a member can't apply: named and quoted for the title, and by the gateway's keys for the action. */
  filters: readonly string[];
  filterKeys: readonly string[];
  noun: Noun;
  memberNoun: Noun;
  members: Map<string, DraftMember>;
  sourceIds: Set<string>;
  count: number;
  omitted: number;
  retryAt: Timestamp | undefined;
}

/** A source in a draft, with what its causes name inside it (the repositories of an account). */
interface DraftMember extends NoticeMember {
  subjects: string[];
}

const earlier = (a: Timestamp | undefined, b: Timestamp | undefined) =>
  a && b ? (timestampMs(a) <= timestampMs(b) ? a : b) : (a ?? b);

/** The causes of a source: its diagnostics, or its state alone from a gateway that sends none. */
function causes(status: SourceStatus): readonly SourceDiagnostic[] {
  if (status.diagnostics?.length) return status.diagnostics;

  if (status.state === "ready") return [];

  return [
    {
      reason: "",
      detail: status.detail,
      action: "",
      actionUrl: "",
      subject: "",
      unit: "",
      retryAt: status.retryAt,
      filters: [],
    },
  ];
}

/**
 * What one member adds to its group's sentence: a count the gateway gave, else the gateway's own sentence. A cause
 * this client has words for (`worded`) drops that sentence: every member would repeat what the group already says.
 */
function memberDetail(cause: SourceDiagnostic, noun: Noun | undefined, worded: boolean): string | undefined {
  if (cause.detail && !worded) return cause.detail;

  if (noun && (cause.affectedCount ?? 0) > 1) return `${cause.affectedCount} ${noun.many}`;

  return cause.omittedCount ? `${cause.omittedCount} left out` : undefined;
}

class Drafts {
  readonly #drafts = new Map<string, Draft>();
  readonly #context: GroupContext;

  constructor(context: GroupContext) {
    this.#context = context;
  }

  add(source: GroupSource, status: SourceStatus, cause: SourceDiagnostic): void {
    const state = status.refreshing && !cause.reason ? "refreshing" : status.state;
    const copy = reasonCopy(cause.reason) ?? (state === "ready" ? undefined : stateCopy(state));

    if (!copy) return;

    const shown: Shown = status.stale
      ? "stale"
      : status.state === "partial" || status.state === "ready"
        ? "part"
        : "none";

    const code = isActionCode(cause.action) ? cause.action : copy.action;
    // Only the canonical GitHub page for the cause's action; the BFF checks it too.
    const url = diagnosticActionUrl(cause.actionUrl, cause.action) || undefined;
    const manage = source.href ?? this.#context.manageHref;
    const service = source.service ?? this.#context.service;
    const unit = countedUnit(cause.unit);
    const noun = unit ?? this.#context.source;
    const filters = cause.filters.map((key) => this.#context.filterLabel?.(key) ?? "");
    const named = filters.every(Boolean) ? filters.map((name) => `“${name}”`) : [];

    const key = [
      cause.reason || `state:${status.state}`,
      copy.soft ? shown : "",
      code ?? "",
      url ?? manage,
      source.computer ?? "",
      service,
      cause.filters.join(","),
      noun.many,
    ].join("\n");

    const draft = this.#drafts.get(key) ?? {
      copy,
      shown,
      code,
      url,
      manage,
      computer: source.computer,
      service,
      filters: named,
      filterKeys: cause.filters,
      noun,
      memberNoun: this.#context.source,
      members: new Map(),
      sourceIds: new Set(),
      count: 0,
      omitted: 0,
      retryAt: undefined,
    };

    this.#drafts.set(key, draft);
    // A source is one member whatever its causes name inside it: the title and the status bar count sources.
    const memberKey = source.key ?? `${source.label}:${status.sourceId}`;
    const retryAt = cause.retryAt ?? status.retryAt;
    const known = draft.members.get(memberKey);
    const inside = cause.subject && !source.label.toLowerCase().includes(cause.subject.toLowerCase());
    const detail = known?.detail ?? memberDetail(cause, unit, reasonCopy(cause.reason) !== undefined);
    const first = earlier(known?.retryAt, retryAt);

    draft.count += unit ? Math.max(cause.affectedCount ?? 1, 1) : Number(!known);
    draft.members.set(memberKey, {
      key: memberKey,
      label: source.label || cause.subject,
      subjects: [...(known?.subjects ?? []), ...(inside ? [cause.subject] : [])],
      ...(detail && { detail }),
      ...(first && { retryAt: first }),
    });
    draft.omitted += cause.omittedCount ?? 0;
    draft.retryAt = earlier(draft.retryAt, retryAt);

    if (status.sourceId) draft.sourceIds.add(status.sourceId);
  }

  groups(): NoticeGroup[] {
    return [...this.#drafts].map(([key, draft]) => this.#group(key, draft));
  }

  #group(key: string, draft: Draft): NoticeGroup {
    // One member that names one thing inside it gives the group its name; several members each say what they name.
    const [lone] = draft.members.values();
    const named = draft.members.size === 1 && lone?.subjects.length === 1 ? lone.subjects[0] : undefined;

    const members = [...draft.members.values()].map(({ subjects, ...member }): NoticeMember => {
      if (named || !subjects.length) return member;

      return { ...member, detail: subjects.join(", ") };
    });

    const [first] = members;

    const subject: CopySubject = {
      count: draft.count,
      label: named ?? first?.label ?? "",
      noun: draft.noun,
      items: this.#context.items,
      service: draft.service,
      shown: draft.shown,
      filters: draft.filters,
      omitted: draft.omitted,
      details: this.#context.details ?? "Some details",
      hint: this.#context.unsupportedHint ?? "",
    };

    const soft = draft.copy.soft && draft.shown !== "none";
    const fix = this.#fix(draft, subject);
    const text = draft.copy.body?.(subject) ?? (members.length === 1 ? first?.detail : undefined);
    const body = [text, fix.sentence].filter(Boolean).join(" ");

    return {
      key,
      kind: soft ? "partial" : draft.copy.kind,
      severity: soft ? "info" : draft.copy.severity,
      title: draft.copy.title(subject),
      ...(body && { body }),
      members,
      noun: draft.memberNoun,
      ...(fix.action && { action: fix.action }),
      ...(draft.retryAt && { retryAt: draft.retryAt }),
      ...(draft.copy.quiet && { quiet: true }),
    };
  }

  /** The group's one action, or the sentence that stands in for a link on a linked computer. */
  #fix(draft: Draft, subject: CopySubject): Fix {
    const { code, computer } = draft;
    const { narrow } = this.#context;

    switch (code) {
      case undefined:
        return {};
      case "retry":
        return { action: { kind: "retry", label: "Retry", sourceIds: [...draft.sourceIds] } };
      case "narrow_scope":
        return narrow ? { action: { kind: "filter", ...narrow } } : {};
      case "remove_filter": {
        const keys = draft.filterKeys;
        const label = keys.length === 1 ? "Remove filter" : keys.length ? "Remove filters" : "Clear filters";

        return { action: { kind: "clear", label, keys } };
      }

      case "update_computer":
        return { sentence: computer ? `Update Canopy on ${computer}.` : "Update Canopy on your gateway." };
      default:
        return this.#link(code, draft, subject);
    }
  }

  #link(code: LinkCode, draft: Draft, subject: CopySubject): Fix {
    const link = LINKS[code];

    if (draft.url) {
      const label = draft.copy.actionLabel ?? link.label;

      return { action: { kind: "link", label, href: draft.url, external: true } };
    }

    if (!link.fallback) return {};

    // The page that fixes it is in Canopy on the computer that owns the source.
    if (draft.computer && link.remote) return { sentence: link.remote(subject, draft.computer) };
    const href = link.fallback.to === "manage" ? draft.manage : link.fallback.to;

    return { action: { kind: "link", label: link.fallback.label, href } };
  }
}

function homeGroups(homes: readonly TrackedHome[], context: GroupContext): NoticeGroup[] {
  const byState = Map.groupBy(
    homes.filter((home) => home.state !== "ready"),
    (home) => home.state,
  );

  return [...byState].flatMap(([state, members]): NoticeGroup[] => {
    if (state === "ready") return [];
    const copy = HOMES[state];
    const [first] = members;

    const subject: CopySubject = {
      count: members.length,
      label: first?.label || "A linked computer",
      noun: COMPUTER,
      items: context.items,
      service: context.service,
      shown: "none",
      filters: [],
      omitted: 0,
      details: "",
      hint: "",
    };

    const body = copy.body?.(subject);

    return [
      {
        key: `home:${state}`,
        kind: copy.kind,
        severity: copy.severity,
        title: copy.title(subject),
        ...(body && { body }),
        members: members.map((home) => ({
          key: `home:${home.homeId}`,
          label: home.label || "A linked computer",
          ...(home.detail && { detail: home.detail }),
        })),
        noun: COMPUTER,
        ...(copy.action === "retry" && { action: { kind: "retry", label: "Retry", sourceIds: [] } }),
      },
    ];
  });
}

/** A read that failed while the rows of an earlier one stay shown. */
export function refreshFailedGroup(): NoticeGroup {
  const subject: CopySubject = {
    count: 1,
    label: "",
    noun: COMPUTER,
    items: "",
    service: "",
    shown: "stale",
    filters: [],
    omitted: 0,
    details: "",
    hint: "",
  };

  const body = REFRESH_FAILED.body?.(subject);

  return {
    key: "refresh_failed",
    kind: REFRESH_FAILED.kind,
    severity: REFRESH_FAILED.severity,
    title: REFRESH_FAILED.title(subject),
    ...(body && { body }),
    members: [],
    noun: COMPUTER,
    action: { kind: "retry", label: "Retry", sourceIds: [] },
  };
}

/**
 * Why a tracked list may be incomplete, as groups: sources and computers that need the same fix (same cause, same
 * action target, same computer) share one notice and one action. What needs the owner comes first, then what Canopy
 * retries on its own, then what is only incomplete; within one of these the group with more members leads.
 */
export function noticeGroups(
  homes: readonly TrackedHome[],
  sources: readonly GroupSource[],
  context: GroupContext,
  options: { refreshFailed?: boolean } = {},
): NoticeGroup[] {
  const drafts = new Drafts(context);

  for (const source of sources) {
    if (!source.status) continue;

    for (const cause of causes(source.status)) drafts.add(source, source.status, cause);
  }

  const groups = [
    ...(options.refreshFailed ? [refreshFailedGroup()] : []),
    ...homeGroups(homes, context),
    ...drafts.groups(),
  ];

  const rank = (group: NoticeGroup) => (group.quiet ? severities.length : severities.indexOf(group.severity));

  return groups.toSorted((a, b) => rank(a) - rank(b) || b.members.length - a.members.length);
}

/** What the status bar says: the most urgent severity and how many sources and computers it covers. */
export function noticeSummary(groups: readonly NoticeGroup[]): { severity: NoticeSeverity; count: number } | undefined {
  const counted = groups.filter((group) => !group.quiet);
  const severity = severities.find((candidate) => counted.some((group) => group.severity === candidate));

  if (!severity) return undefined;
  const members = new Set<string>();
  let bare = 0;

  for (const group of counted) {
    if (group.severity !== severity) continue;

    if (!group.members.length) bare++;

    for (const member of group.members) members.add(member.key);
  }

  return { severity, count: members.size + bare };
}

/** Whether a source's state or diagnostics say it is still being read. */
export const sourceReading = (status: SourceStatus | undefined): boolean =>
  !!status &&
  (status.refreshing === true ||
    status.state === "refreshing" ||
    !!status.diagnostics?.some((cause) => cause.reason === "catalogue_refreshing"));

/** What a notice's action does in its list; an action without its handler does not show. */
export interface NoticeHandlers {
  /** Reads these sources again; none means the whole list. */
  onretry: (sourceIds: readonly string[]) => void;
  /** Opens the filter menu at a dimension (`project`). */
  onfilter?: ((dimension: string) => void) | undefined;
  /** Removes the filters with these keys; none means every filter. */
  onclear?: ((keys: readonly string[]) => void) | undefined;
}
