import { useState } from "react";
import { Text, View } from "react-native";
import { timestampFromMs, timestampMs } from "@bufbuild/protobuf/wkt";
import { formatRelative } from "@canopy/domain/format";
import { Button, EmptyState, Sheet } from "../../ui/components";
import { styles, useColors } from "../../ui/theme";
import { useTimeLabel } from "../../ui/time";
import { useOpenSettingsSection } from "../settings/navigation";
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

        const detail = d?.detail || status.detail || "Some results are missing. Check access and retry.";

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
}

export function TrackerEmpty({ feed, status, kind, close }: Props & { kind: Tracker }) {
  const settings = useOpenSettingsSection();

  if (status.count)
    return <EmptyState title={kind + " may be missing"} description="Check the list status for details." />;

  if (status.syncing) return <EmptyState title={`Loading ${kind.toLowerCase()}…`} />;

  if (
    feed.query ||
    Object.entries(feed.filters ?? defaults).some(([field, value]) => (field === "state" ? value !== "open" : !!value))
  )
    return (
      <EmptyState title={`No matching ${kind.toLowerCase()}`} description="Try another search or clear the filters." />
    );

  if (feed.pages.some((p) => p.sources.length)) return <EmptyState title={`No open ${kind.toLowerCase()}`} />;
  const issues = kind === "Issues";

  return (
    <EmptyState
      title={issues ? "Connect an issue tracker" : "No project repositories"}
      description={issues ? "Connect GitHub, Linear or Jira in Settings." : "Add a project with a GitHub repository."}
      action={
        <Button
          title={issues ? "Open Connectors" : "Open Projects"}
          onPress={() => {
            close();
            settings(issues ? "connectors" : "projects");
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
}: {
  problem: Problem;
  feed: Feed;
  close: () => void;
  back: () => void;
}) {
  const c = useColors();
  const settings = useOpenSettingsSection();
  const { detail, labels, action, retry } = problem;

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
          title={projects ? "Open Projects" : connectors ? "Open Connectors" : "Open GitHub settings"}
          onPress={() => {
            close();
            settings(projects ? "projects" : connectors ? "connectors" : "github");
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
          {!status.count && <Text style={[styles.body, { color: c.text }]}>The list is up to date.</Text>}
          {status.groups.map((problem) => (
            <ProblemRow
              key={problem.detail + problem.action + problem.retry}
              problem={problem}
              close={close}
              back={back}
              feed={feed}
            />
          ))}
        </Sheet>
      )}
    </View>
  );
}
