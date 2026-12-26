import { useState } from "react";
import { Text, View } from "react-native";
import { timestampFromMs, timestampMs } from "@bufbuild/protobuf/wkt";
import { formatRelative } from "@canopy/domain/format";
import { findTask } from "@canopy/client-state/discovery/catalog";
import { safeFailureDetail } from "@canopy/domain/failures";
import { Button, EmptyState, Sheet } from "../../ui/components";
import { styles, useColors } from "../../ui/theme";
import { useTimeLabel } from "../../ui/time";
import { useOpenSettingsSection } from "../settings/navigation";
import { useAppearance } from "../../state/appearance";
import { useDiscovery } from "../explore/actions";
import { DiscoveryHint } from "../explore/DiscoveryHint";
import { defaults, type Page, type Tracker } from "./tracker-data";
import type { Feed } from "./useTracker";

interface Problem {
  detail: string;
  labels: string[];
  action: string;
  retry: number;
  sources: string[];
}

const actions = new Map([
  ["account_required", "connect_github"],
  ["installation_required", "install_app"],
  ["unsupported_filter", "remove_filter"],
  ["reconnect_required", "reconnect_connector"],
]);

export function listStatus(pages: Page[], updated: number) {
  const groups = new Map<string, Problem>();
  let syncing = false;
  let cached = false;
  let count = 0;
  let oldest = updated;

  function add(label: string, detail: string, action: string, retry: number, source = "") {
    const key = [detail, action, retry].join("\n");
    const entry: Problem = groups.get(key) ?? { labels: [], detail, action, retry, sources: [] };
    entry.labels.push(label);

    if (source) entry.sources.push(source);
    groups.set(key, entry);
  }

  for (const page of pages) {
    const { home } = page;

    if (page.error) {
      count++;
      add(home.label, page.error, home.problem ? "" : "retry", 0);
    }

    for (const { status, label, account } of page.sources) {
      if (!status) continue;
      const reading = status.refreshing || status.state === "refreshing";
      syncing ||= reading;
      cached ||= status.stale;

      if (status.cachedAt) oldest = Math.min(oldest, timestampMs(status.cachedAt));

      if ((status.state === "ready" || status.state === "refreshing") && !status.diagnostics.length) continue;
      count++;
      const name = home.id ? label + " · " + home.label : label;
      const diagnostics = status.diagnostics.length ? status.diagnostics : [undefined];

      for (const d of diagnostics) {
        const retry = d?.retryAt ?? status.retryAt;
        let action = d?.action || actions.get(status.state) || "retry";

        if (action === "reconnect_connector" && account?.kind === "native") action = "connect_github";

        const detail = safeFailureDetail(
          d?.detail || status.detail || "Some results are missing. Check access and retry.",
        );

        const remoteAction = home.id && !["retry", "remove_filter", "narrow_scope"].includes(action);
        add(
          name,
          remoteAction ? detail + " Check settings on " + home.label + "." : detail,
          remoteAction ? "" : action,
          retry ? timestampMs(retry) : 0,
          status.sourceId,
        );
      }
    }
  }

  return { groups: [...groups.values()], count, syncing, cached, oldest };
}

export type Status = ReturnType<typeof listStatus>;

interface Props {
  feed: Feed;
  status: Status;
  close: () => void;
  show: () => void;
  review: boolean;
}

export function hasFilters(feed: Feed) {
  return Object.entries(feed.filters ?? defaults).some(([field, value]) =>
    field === "state" ? value !== "open" : !!value,
  );
}

function workflowExample(kind: Tracker, pages: Page[]) {
  if (kind === "Pull requests") return findTask("investigate-checks");
  const sources = pages.flatMap((page) => page.sources);

  if (sources.some(({ account }) => account?.provider === "github")) return findTask("triage-issues");

  if (sources.some(({ account }) => account?.provider === "atlassian")) return findTask("plan-jira");
}

export function TrackerEmpty({ feed, status, kind, close, review }: Props & { kind: Tracker }) {
  const settings = useOpenSettingsSection();
  const discovery = useDiscovery();
  const { threadsEnabled, tipsEnabled } = useAppearance();

  if (status.count)
    return (
      <EmptyState
        title={kind + " may be missing"}
        description="Choose Check status to review access and connection problems."
      />
    );

  if (status.syncing) return <EmptyState title={`Loading ${kind.toLowerCase()}…`} />;

  if (feed.query || hasFilters(feed))
    return (
      <EmptyState
        title={`No matching ${kind.toLowerCase()}`}
        description={feed.query ? "Try another search." : "Try another state or project."}
        action={hasFilters(feed) && <Button title="Clear filters" onPress={() => feed.apply(defaults)} />}
      />
    );

  if (feed.pages.some((p) => p.sources.length)) {
    const title = `No open ${kind.toLowerCase()}`;

    if (!tipsEnabled) return <EmptyState title={title} />;
    const example = workflowExample(kind, feed.pages);

    return (
      <EmptyState
        title={title}
        description={example?.message ?? "Turn a sample bug report into a test plan."}
        action={
          <Button
            title={example ? "Preview workflow" : "View example"}
            onPress={() => {
              close();
              discovery.explore(example?.id ?? "bug-report");
            }}
          />
        }
      />
    );
  }

  const issues = kind === "Issues";
  const openProjects = !issues && threadsEnabled;

  return (
    <EmptyState
      title={issues ? "Connect an issue tracker" : "No project repositories"}
      description={
        issues
          ? "Connect GitHub, Linear or Jira to see issues assigned to you."
          : openProjects
            ? "Add a project with a GitHub repository to see changes waiting for review."
            : "Turn on Threads in General, then add a project with a GitHub repository."
      }
      action={
        <Button
          title={issues ? "Open Connectors" : openProjects ? "Open Projects" : "Open General"}
          onPress={() => {
            close();
            settings(
              issues ? "connectors" : openProjects ? "projects" : "general",
              review ? { fromTask: "review-pr" } : undefined,
            );
          }}
        />
      }
    />
  );
}

function ProblemRow({
  problem,
  feed,
  close,
  back,
  review,
}: {
  problem: Problem;
  feed: Feed;
  close: () => void;
  back: () => void;
  review: boolean;
}) {
  const c = useColors();
  const settings = useOpenSettingsSection();
  const { detail, labels, action, retry } = problem;
  const { threadsEnabled } = useAppearance();

  const wait = useTimeLabel((now) => (now < retry ? `Retry in ${Math.ceil((retry - now) / 1000)} s` : ""), !!retry);

  const expanded = labels.length <= 4;
  const [all, setAll] = useState(false);
  const connectors = action === "reconnect_connector" || action === "review_tools";
  const projects = action === "open_projects";

  return (
    <View style={[styles.divider, { borderColor: c.rule, gap: 8, paddingBottom: 16 }]}>
      <Text style={[styles.label, { color: c.strong }]}>{(all ? labels : labels.slice(0, 4)).join(", ")}</Text>
      {!expanded && (
        <Button
          title={all ? "Show less" : `Show ${labels.length - 4} more`}
          size="sm"
          variant="text"
          onPress={() => setAll(!all)}
        />
      )}
      <Text style={[styles.meta, { color: c.text }]}>{detail}</Text>
      {action === "retry" ? (
        <Button
          size="sm"
          disabled={!!wait}
          title={wait || "Retry"}
          onPress={() => {
            back();
            feed.retry(problem.sources);
          }}
        />
      ) : action === "remove_filter" ? (
        <Button
          size="sm"
          title="Clear filters"
          onPress={() => {
            feed.apply(defaults);
            back();
          }}
        />
      ) : action === "narrow_scope" ? (
        <Text style={[styles.meta, { color: c.muted }]}>Narrow the search or choose a project.</Text>
      ) : action && action !== "update_computer" ? (
        <Button
          size="sm"
          title={
            projects
              ? threadsEnabled
                ? "Open Projects"
                : "Review Threads in General"
              : connectors
                ? "Open Connectors"
                : "Open GitHub settings"
          }
          onPress={() => {
            close();
            settings(
              projects ? (threadsEnabled ? "projects" : "general") : connectors ? "connectors" : "github",
              review ? { fromTask: "review-pr" } : undefined,
            );
          }}
        />
      ) : null}
    </View>
  );
}

export function TrackerStatus({
  feed,
  status,
  show,
  close,
  visible,
  back,
  review,
}: Props & { visible: boolean; back: () => void }) {
  const c = useColors();
  const age = useTimeLabel((now) => formatRelative(timestampFromMs(status.oldest), now), !!status.oldest);

  const label = feed.problem
    ? "Unavailable"
    : feed.loading || status.syncing
      ? "Syncing…"
      : (status.cached ? "Cached " : "Updated ") + age;

  return (
    <View style={[styles.row, { minHeight: 50, paddingHorizontal: 16, borderTopWidth: 1, borderColor: c.rule }]}>
      <Text numberOfLines={2} style={[styles.meta, { flex: 1, color: c.muted }]}>
        {label}
      </Text>
      {!!status.count && (
        <Button title={`Check status (${status.count})`} size="sm" icon="exclamation-circle" onPress={show} />
      )}
      {visible && (
        <Sheet title="List status" visible onClose={back}>
          {review && !!status.count && (
            <DiscoveryHint
              stage={2}
              text="Check the affected repositories. Return to Pull requests after restoring access."
            />
          )}
          {!status.count && <Text style={[styles.body, { color: c.text }]}>The list is up to date.</Text>}
          {status.groups.map((problem) => (
            <ProblemRow
              key={problem.detail + problem.action + problem.retry}
              problem={problem}
              close={close}
              back={back}
              feed={feed}
              review={review}
            />
          ))}
        </Sheet>
      )}
    </View>
  );
}
