import { memo, useMemo } from "react";
import { Pressable, SectionList, Text, View } from "react-native";
import { formatAge } from "@canopy/domain/format";
import { checkLook } from "@canopy/domain/github-pr";
import type { connectors, github } from "@canopy/contracts";
import { Button, EmptyState } from "../../ui/components";
import { ListSkeleton } from "../../ui/Skeleton";
import { Icon } from "../../ui/Icon";
import { styles, useColors, font } from "../../ui/theme";
import { PullRequestStatus } from "../github/PullRequestStatus";
import { groups, type Entry, type Tracker } from "./tracker-data";
import type { Feed } from "./useTracker";

export function issueStatus(issue: connectors.IssueListItem) {
  return (
    issue.status.trim() || (issue.state === "open" ? "Open" : issue.state === "closed" ? "Closed" : "Unknown state")
  );
}

export function checkLabel(state: string) {
  if (state.toLowerCase() === "expected") return "CI expected";
  const checks = checkLook(state);

  return checks.label === "Checks unavailable" ? checks.label : "CI " + checks.label.toLowerCase();
}

function pullDetails(pr: github.ProjectPullRequestRow) {
  const review = pr.reviewDecision.toLowerCase();
  const linked = pr.linkedThreadCount || pr.linkedThreadIds.length;

  return [
    `#${pr.number}`,
    pr.state === "open" ? "" : pr.state === "draft" ? "Draft" : pr.state === "merged" ? "Merged" : "Closed",
    pr.author,
    checkLabel(pr.checksState),
    review === "changes_requested" ? "Changes requested" : review === "approved" ? "Approved" : "",
    linked ? `${linked} ${linked === 1 ? "thread" : "threads"}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

function attention(pr: github.ProjectPullRequestRow) {
  return [
    pr.viewerRelations.includes("review_requested") ? "Review requested" : "",
    pr.viewerRelations.includes("assigned") ? "Assigned to me" : "",
    pr.accessKind === "mcp" ? "Opens on GitHub" : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

type Select = (entry: Entry) => void;

const TrackerRow = memo(function TrackerRow({ entry, onSelect }: { entry: Entry; onSelect: Select }) {
  const c = useColors();
  const { item } = entry;

  const details =
    "canonicalKey" in item
      ? [item.key, issueStatus(item), item.assigneeLabel || "Unassigned"].join(" · ")
      : pullDetails(item);

  const extra = "number" in item ? attention(item) : "";

  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => onSelect(entry)}
      style={({ pressed }) => [
        styles.row,
        styles.divider,
        {
          alignItems: "flex-start",
          paddingVertical: 12,
          paddingHorizontal: 16,
          borderColor: c.rule,
          backgroundColor: pressed ? c.pressed : c.surface,
        },
      ]}
    >
      <View style={{ paddingTop: 3 }}>
        {"number" in item ? (
          <PullRequestStatus state={item.state} iconOnly />
        ) : (
          <Icon
            name={item.state === "closed" ? "check-circle" : "circle-dot"}
            color={item.state === "open" ? c.accent : c.icon}
          />
        )}
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <View style={[styles.row, { alignItems: "flex-start" }]}>
          <Text numberOfLines={2} style={[styles.chrome, { flex: 1, color: c.strong, fontFamily: font.medium }]}>
            {item.title}
          </Text>
          <Text style={[styles.chromeMeta, { color: c.muted }]}>{formatAge(item.updatedAt)}</Text>
        </View>
        <Text numberOfLines={2} style={[styles.chromeMeta, { color: c.muted }]}>
          {details}
        </Text>
        {!!extra && <Text style={[styles.chromeMeta, { color: c.accent }]}>{extra}</Text>}
      </View>
    </Pressable>
  );
});

export function TrackerList({
  feed,
  kind,
  onSelect,
  empty,
  guide,
}: {
  feed: Feed;
  kind: Tracker;
  onSelect: Select;
  empty: React.ReactElement;
  guide?: React.ReactElement;
}) {
  const c = useColors();
  const sections = useMemo(() => groups(feed.pages), [feed.pages]);

  const placeholder = feed.problem ? (
    <EmptyState
      title={kind + " unavailable"}
      description={feed.problem}
      action={feed.canRetry && <Button title="Retry" onPress={feed.refresh} />}
    />
  ) : (
    empty
  );

  return (
    <SectionList
      sections={feed.problem ? [] : sections}
      ListHeaderComponent={guide ? <View style={{ paddingHorizontal: 16 }}>{guide}</View> : undefined}
      style={styles.fill}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      stickySectionHeadersEnabled
      keyExtractor={(row) => row.key}
      renderSectionHeader={({ section }) => (
        <Text
          numberOfLines={2}
          accessibilityRole="header"
          style={[
            styles.overlayHeading,
            { backgroundColor: c.sidebar, color: c.soft, paddingHorizontal: 16, paddingVertical: 8 },
          ]}
        >
          {section.title}
        </Text>
      )}
      renderItem={({ item }) => <TrackerRow entry={item} onSelect={onSelect} />}
      ListEmptyComponent={
        !feed.problem && feed.loading ? <ListSkeleton rows={5} /> : <View style={{ padding: 12 }}>{placeholder}</View>
      }
      ListFooterComponent={
        !feed.problem && feed.pages.some((p) => p.cursor) ? (
          <View style={{ padding: 12 }}>
            <Button title="Load more" busy={feed.paging} disabled={feed.loading} onPress={feed.more} />
          </View>
        ) : undefined
      }
    />
  );
}
