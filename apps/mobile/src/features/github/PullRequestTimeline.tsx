import { useCallback, useState, type ReactNode } from "react";
import { FlatList, Text, View } from "react-native";
import { activityFilters, pullRequestActivity } from "@canopy/domain/github-read";
import { useSession } from "../../state/session";
import { PickerSheet } from "../../ui/Picker";
import { usePickerAnchor } from "../../ui/PickerPopover";
import { Button } from "../../ui/components";
import { useColors, useTypography } from "../../ui/theme";
import { useContentPadding } from "../../ui/ScreenFrame";
import { usePages } from "./usePages";
import { PageStatus } from "./PageStatus";
import { ActivityRow } from "./ActivityRow";
import { IconAction } from "./IconAction";
import type { github } from "@canopy/contracts";
import { CommentComposer } from "./CommentComposer";
import { ListSkeleton } from "../../ui/Skeleton";
import { Viewport, ViewportContext } from "../../ui/viewport";
import { ReviewFixes, useFixIndex } from "./fixes";
import { usePanelScroll } from "./panel-view";

function useTimelineRead(id: string, kind: string, oldestFirst: boolean, scope: string, active: boolean) {
  const { client } = useSession();

  const pages = usePages(
    useCallback(
      (cursor: string, refresh: boolean, signal?: AbortSignal) =>
        client!.api.listPullRequestTimeline(
          { pullRequestId: id, cursor, refresh, kind, oldestFirst },
          { ...(signal && { signal }) },
        ),
      [client, id, kind, oldestFirst],
    ),
    id,
    `${id}:reviews`,
    false,
    `timeline:${scope}:${kind}:${oldestFirst}`,
    active,
  );

  const reviews = usePages(
    useCallback(
      (cursor: string, refresh: boolean, signal?: AbortSignal) =>
        client!.api.listPullRequestReviewThreads({ pullRequestId: id, cursor, refresh }, { ...(signal && { signal }) }),
      [client, id],
    ),
    id,
    `${id}:reviews`,
    false,
    `reviews:${scope}`,
    active,
  );

  return { pages, reviews };
}

function TimelineOrder({ oldestFirst, onPress }: { oldestFirst: boolean; onPress: () => void }) {
  return (
    <IconAction
      icon={oldestFirst ? "arrow-up" : "arrow-down"}
      label={oldestFirst ? "Oldest first" : "Newest first"}
      selected={oldestFirst}
      onPress={onPress}
    />
  );
}

function TimelineFooter({
  id,
  snapshot,
  pages,
  reviews,
  includeThreads,
  onMore,
}: {
  id: string;
  snapshot: github.PullRequestSnapshot;
  pages: ReturnType<typeof useTimelineRead>["pages"];
  reviews: ReturnType<typeof useTimelineRead>["reviews"];
  includeThreads: boolean;
  onMore: () => void;
}) {
  return (
    <View style={{ gap: 8, paddingTop: 16 }}>
      {(!!pages.current?.page?.nextCursor || (includeThreads && !!reviews.current?.page?.nextCursor)) && (
        <Button title="Show more activity" variant="ghost" disabled={pages.busy || reviews.busy} onPress={onMore} />
      )}
      <PageStatus
        page={pages.current?.page}
        busy={pages.busy}
        error={pages.error}
        retry={() => void pages.read(false, true)}
      />
      {includeThreads && (
        <PageStatus
          page={reviews.current?.page}
          busy={reviews.busy}
          error={reviews.error}
          retry={() => void reviews.read(false, true)}
        />
      )}
      <CommentComposer key={`${snapshot.accountId}:${id}`} snapshot={snapshot} />
    </View>
  );
}

export function PullRequestTimeline({
  id,
  snapshot,
  header,
  active = true,
}: {
  id: string;
  snapshot: github.PullRequestSnapshot;
  header: ReactNode;
  active?: boolean;
}) {
  const padding = useContentPadding(),
    c = useColors(),
    type = useTypography();

  const fixes = useFixIndex(snapshot);
  const [viewport] = useState(() => new Viewport());
  const scroll = usePanelScroll("timeline", viewport.refresh);
  const anchor = usePickerAnchor();

  const [kind, setKind] = useState(""),
    [oldestFirst, setOldest] = useState(false),
    [picker, setPicker] = useState(false);

  const includeThreads = !kind || kind === "review";

  const { pages, reviews } = useTimelineRead(
    id,
    kind,
    oldestFirst,
    `${snapshot.accountId}:${snapshot.accessRevision}:${snapshot.summary?.headSha}`,
    active,
  );

  const rows = pullRequestActivity(
    pages.pages.flatMap((p) =>
      p.items.filter((item) => {
        const entry = item.content.value;

        return entry && (item.content.case !== "event" || entry.createdAt || entry.body.trim());
      }),
    ),
    includeThreads ? reviews.pages.flatMap((p) => p.threads) : [],
    oldestFirst,
  );

  async function more() {
    if (pages.current?.page?.nextCursor) await pages.read(true);

    if (includeThreads && reviews.current?.page?.nextCursor) await reviews.read(true);
  }

  return (
    <>
      <ReviewFixes value={fixes}>
        <ViewportContext.Provider value={viewport}>
          <FlatList
            {...scroll}
            data={rows}
            keyExtractor={(row) => row.key}
            initialNumToRender={10}
            maxToRenderPerBatch={8}
            windowSize={7}
            updateCellsBatchingPeriod={32}
            contentContainerStyle={padding}
            ListHeaderComponent={
              <View style={{ gap: 12 }}>
                {header}
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    borderBottomWidth: 1,
                    borderColor: c.line,
                  }}
                >
                  <Button
                    ref={anchor}
                    title={activityFilters.find((f) => f.value === kind)?.label ?? "All activity"}
                    variant="ghost"
                    onPress={() => setPicker(true)}
                  />
                  <TimelineOrder {...{ oldestFirst }} onPress={() => setOldest(!oldestFirst)} />
                </View>
              </View>
            }
            renderItem={({ item }) => <ActivityRow id={id} snapshot={snapshot} row={item} />}
            ListEmptyComponent={
              pages.current ? (
                <Text style={[type.meta, { color: c.muted }]}>No matching activity</Text>
              ) : !pages.error ? (
                <ListSkeleton rows={3} avatar inset={false} />
              ) : undefined
            }
            ListFooterComponent={
              <TimelineFooter
                id={id}
                snapshot={snapshot}
                pages={pages}
                reviews={reviews}
                includeThreads={includeThreads}
                onMore={() => void more()}
              />
            }
          />
        </ViewportContext.Provider>
      </ReviewFixes>
      <PickerSheet
        anchor={anchor}
        title="Activity filter"
        visible={picker}
        value={kind}
        onClose={() => setPicker(false)}
        onSelect={(value) => {
          setKind(value);
          setPicker(false);
        }}
        sections={[{ options: activityFilters }]}
      />
    </>
  );
}
