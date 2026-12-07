import type { Timestamp } from "@bufbuild/protobuf/wkt";
import type { moduleLists } from "@canopy/contracts";
import type { TrackedHome } from "./tracked-feed.svelte.ts";

export type NoticeTone = "info" | "warning" | "error";

/** One reason a tracked list may be incomplete: a computer or an account it could not read in full. */
export interface SourceNotice {
  key: string;
  tone: NoticeTone;
  title: string;
  detail?: string;
  /** When the source accepts reads again; shown as relative time. */
  retryAt?: Timestamp;
  action?: { label: string; href: string };
}

/** How a module names its list and its service, and where the owner fixes access to a source. */
export interface NoticeContext {
  /** What the list holds, in the plural (`pull requests`). */
  items: string;
  /** The service the sources read (`GitHub`). */
  service: string;
  /** The fix for a source that needs an account or an app installation, by its label. */
  access: (state: "account_required" | "installation_required", label: string) => { title: string; detail: string };
  /** Where access is managed: this gateway's page, or a computer's name for a linked one. */
  manage: { href: string } | { computer: string };
}

const notice = (
  key: string,
  tone: NoticeTone,
  title: string,
  detail: string | undefined,
  extra: Pick<SourceNotice, "retryAt" | "action"> = {},
): SourceNotice => ({
  key,
  tone,
  title,
  ...(detail && { detail }),
  ...extra,
});

/** A linked computer the list could not read; none for a ready one. */
export function homeNotice(home: TrackedHome, { items }: NoticeContext): SourceNotice | undefined {
  const key = `home:${home.homeId}`;

  switch (home.state) {
    case "ready":
      return undefined;
    case "offline":
      return notice(key, "warning", `${home.label} is offline`, `Its ${items} show again when it reconnects.`);
    case "unsupported":
      return notice(
        key,
        "info",
        `${home.label} needs a Canopy update`,
        `Update Canopy on that computer to list its ${items}.`,
      );
    case "unavailable":
      return notice(key, "warning", `Couldn't read ${home.label}`, home.detail || "Refresh to try again.");
  }
}

/** The fix for missing access: a link on this gateway, the computer to open for a linked one. */
function manageAction(manage: NoticeContext["manage"], detail: string) {
  return "href" in manage
    ? { detail, extra: { action: { label: "Manage access", href: manage.href } } }
    : { detail: `${detail} Manage access in Canopy on ${manage.computer}.`, extra: {} };
}

/** A source (one repository's access, one account) that returned no rows or only some; none when it is ready. */
export function sourceNotice(
  status: moduleLists.ModuleSourceState,
  label: string,
  context: NoticeContext,
  identity = `${label}:${status.sourceId}`,
): SourceNotice | undefined {
  const { items, service } = context;
  const key = `source:${identity}`;
  const detail = status.detail || undefined;

  switch (status.state) {
    case "ready":
      return undefined;
    case "refreshing":
      return notice(key, "info", `Still reading ${label}`, `Refresh in a moment to see all its ${items}.`);
    case "partial":
      return notice(key, "info", `Some ${items} from ${label} may be missing`, detail);
    case "account_required":
    case "installation_required": {
      const fix = context.access(status.state, label);
      const { detail: text, extra } = manageAction(context.manage, detail ?? fix.detail);

      return notice(key, "warning", fix.title, text, extra);
    }

    case "rate_limited":
      return notice(
        key,
        "warning",
        `${service} limited requests for ${label}`,
        status.retryAt ? undefined : "Refresh later to try again.",
        status.retryAt ? { retryAt: status.retryAt } : {},
      );
    case "reconnect_required": {
      const reason = detail ?? "Its sign-in expired or lost access.";
      const { manage } = context;

      return "href" in manage
        ? notice(key, "warning", `Reconnect ${label}`, reason, {
            action: { label: "Open Connectors", href: manage.href },
          })
        : notice(key, "warning", `Reconnect ${label}`, `${reason} Reconnect it in Canopy on ${manage.computer}.`);
    }

    case "unsupported":
      return notice(key, "info", `Canopy can't list ${items} from ${label}`, detail);
    case "unsupported_filter":
      return notice(
        key,
        "info",
        `${label} doesn't support this filter`,
        detail ?? `Its ${items} don't show while the filter is on.`,
      );
    default:
      return notice(key, "warning", `Couldn't read ${label}`, detail ?? "Refresh to try again.");
  }
}

const toneOrder: readonly NoticeTone[] = ["error", "warning", "info"];

/** A source of a page: its status and name, and what differs from the module's context for it. */
export interface NoticeSource {
  /** What tells this source from another of the same name (computer, account, site); its name and id by default. */
  key?: string | undefined;
  status?: moduleLists.ModuleSourceState | undefined;
  label: string;
  /** A linked computer's name: access is managed in Canopy there. */
  computer?: string | undefined;
  /** Where this source's access is managed on this gateway, when not at the module's page. */
  href?: string | undefined;
  /** The service this source reads, when the module reads several. */
  service?: string | undefined;
}

/**
 * Notices of a page, each once: what needs the owner first (errors, warnings), then what may only be incomplete.
 * A source on a linked computer (`computer`) names that computer where access is managed.
 */
export function trackedNotices(
  homes: readonly TrackedHome[],
  sources: readonly NoticeSource[],
  context: NoticeContext,
): SourceNotice[] {
  const entries = [
    ...homes.map((home) => homeNotice(home, context)),
    ...sources.map(({ key, status, label, computer, href, service }) => {
      if (!status) return undefined;
      const manage = computer ? { computer } : href ? { href } : context.manage;

      return sourceNotice(status, label, { ...context, manage, ...(service && { service }) }, key);
    }),
  ];

  const unique = [...new Map(entries.flatMap((entry) => (entry ? [[entry.key, entry] as const] : []))).values()];

  return unique.toSorted((a, b) => toneOrder.indexOf(a.tone) - toneOrder.indexOf(b.tone));
}
