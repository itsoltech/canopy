import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { SectionList, StyleSheet, Text, View } from "react-native";
import type { github } from "@canopy/contracts";
import { fileRows, sinceReviewFilter } from "@canopy/domain/github-read";
import { useContentPadding } from "../../ui/ScreenFrame";
import { usePickerAnchor, type PickerAnchor } from "../../ui/PickerPopover";
import { useColors, useTypography } from "../../ui/theme";
import { useCodeRead } from "./useCodeRead";
import { PageControls } from "./PageControls";
import { CodeToolbar, CommitFilter } from "./CodeToolbar";
import { CodeFileHeader, CodeFileDiff, CodeFolder } from "./CodeFile";
import { ViewedCheckbox } from "./ViewedCheckbox";
import { useViewedCount } from "./useViewedCount";
import { useReviewDraft } from "./useReviewDraft";
import { ReviewCheckpoint } from "./ReviewCheckpoint";
import { ReviewBar } from "./ReviewBar";
import { ListSkeleton } from "../../ui/Skeleton";
import { usePanelScroll } from "./panel-view";

function CodeListHeader({
  header,
  checkpoint,
  commitSha,
  commitAnchor,
  count,
  tree,
  viewed,
  onTree,
  onCommit,
}: {
  header: ReactNode;
  checkpoint: ReactNode;
  commitSha: string;
  commitAnchor: PickerAnchor;
  count: string;
  tree: boolean;
  viewed: string;
  onTree: () => void;
  onCommit: () => void;
}) {
  const c = useColors();
  const type = useTypography();

  return (
    <View style={{ gap: 12 }}>
      {header}
      <CodeToolbar
        commit={commitSha}
        commitAnchor={commitAnchor}
        count={count}
        tree={tree}
        onTree={onTree}
        onCommit={onCommit}
        viewed={viewed}
      />
      {checkpoint}
      {!!commitSha && commitSha !== sinceReviewFilter && (
        <Text style={[type.meta, { color: c.muted }]}>Changes against this commit’s first parent</Text>
      )}
    </View>
  );
}

type CodeSection = ReturnType<typeof fileRows>[number] & { data: github.PullRequestFile[] };

function CodeSectionHeader({
  section,
  collapsed,
  selectedPath,
  snapshot,
  stale,
  onToggleFolder,
  onToggleFile,
  onViewedState,
  onViewedSettled,
}: {
  section: CodeSection;
  collapsed: Set<string>;
  selectedPath: string | undefined;
  snapshot: github.PullRequestSnapshot;
  stale: boolean;
  onToggleFolder: (key: string) => void;
  onToggleFile: (file: github.PullRequestFile) => void;
  onViewedState: ReturnType<typeof useViewedCount>["change"];
  onViewedSettled: () => Promise<void>;
}) {
  const c = useColors();

  if (section.kind === "folder") {
    return (
      <CodeFolder
        depth={section.depth}
        name={section.name}
        open={!collapsed.has(section.key)}
        onPress={() => onToggleFolder(section.key)}
      />
    );
  }

  return (
    <View style={[styles.fileHeader, { backgroundColor: c.background, borderColor: c.line }]}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <CodeFileHeader
          file={section.file}
          depth={section.depth}
          active={selectedPath === section.file.path}
          onPress={() => onToggleFile(section.file)}
        />
      </View>
      <ViewedCheckbox
        file={section.file}
        snapshot={snapshot}
        stale={stale}
        onState={onViewedState}
        onSettled={onViewedSettled}
      />
    </View>
  );
}

function useCodeTree(files: readonly github.PullRequestFile[], selectedPath: string | undefined) {
  const [tree, setTree] = useState(false);
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const rows = useMemo(() => fileRows(files, tree, collapsed), [files, tree, collapsed]);

  const sections = useMemo<CodeSection[]>(
    () =>
      rows.map((row) => ({
        ...row,
        data: row.kind === "file" && selectedPath === row.file.path ? [row.file] : [],
      })),
    [rows, selectedPath],
  );

  const toggleFolder = useCallback((key: string) => {
    setCollapsed((previous) => {
      const next = new Set(previous);

      if (!next.delete(key)) next.add(key);

      return next;
    });
  }, []);

  return { tree, setTree, collapsed, sections, toggleFolder };
}

function useFileDiff(snapshot: github.PullRequestSnapshot, read: ReturnType<typeof useCodeRead>) {
  const { commitSha, patch, busy, error, open } = read;
  const draft = useReviewDraft(snapshot);

  const renderItem = useCallback(
    ({ item }: { item: github.PullRequestFile }) => (
      <CodeFileDiff
        file={item}
        patch={patch}
        busy={busy}
        error={error}
        onRetry={() => void open(item)}
        snapshot={snapshot}
        draft={draft}
        historical={!!commitSha || !item.sourcePage || !!patch?.reviewedSha}
      />
    ),
    [busy, commitSha, draft, error, open, patch, snapshot],
  );

  return { renderItem, draft };
}

export function PullRequestCode({
  snapshot,
  header,
  active = true,
}: {
  snapshot: github.PullRequestSnapshot;
  header: ReactNode;
  active?: boolean;
}) {
  const padding = useContentPadding();
  const scroll = usePanelScroll("code");

  const read = useCodeRead(snapshot, active);
  const { pages, commits, commitSha, setCommit, selected, toggle } = read;

  const [picker, setPicker] = useState(false);
  const commitAnchor = usePickerAnchor();
  const pickerOpened = useRef(false);

  if (picker) pickerOpened.current = true;
  const comparing = commitSha === sinceReviewFilter;
  const files = pages.current?.files ?? [];
  const { tree, setTree, collapsed, sections, toggleFolder } = useCodeTree(files, selected?.path);
  const viewed = useViewedCount(pages.current);
  const { renderItem, draft } = useFileDiff(snapshot, read);
  const fileCount = commitSha ? `${files.length}${pages.current?.page?.nextCursor ? "+" : ""}` : String(snapshot.files);

  const refreshPages = useCallback(() => pages.read(false, true), [pages]);

  const renderSectionHeader = useCallback(
    ({ section }: { section: CodeSection }) => (
      <CodeSectionHeader
        section={section}
        collapsed={collapsed}
        selectedPath={selected?.path}
        snapshot={snapshot}
        stale={!!pages.current?.page?.stale}
        onToggleFolder={toggleFolder}
        onToggleFile={toggle}
        onViewedState={viewed.change}
        onViewedSettled={refreshPages}
      />
    ),
    [
      collapsed,
      pages.current?.page?.stale,
      refreshPages,
      selected?.path,
      snapshot,
      toggle,
      toggleFolder,
      viewed.change,
    ],
  );

  return (
    <>
      <ReviewBar snapshot={snapshot} draft={draft} />
      <SectionList
        {...scroll}
        sections={sections}
        keyExtractor={(file) => file.path}
        initialNumToRender={12}
        maxToRenderPerBatch={8}
        windowSize={5}
        updateCellsBatchingPeriod={32}
        stickySectionHeadersEnabled
        contentContainerStyle={padding}
        ListEmptyComponent={!pages.current && !pages.error ? <ListSkeleton rows={4} inset={false} /> : undefined}
        ListHeaderComponent={
          <CodeListHeader
            header={header}
            checkpoint={
              (!commitSha || comparing) &&
              pages.current?.reviewedSha !== undefined && (
                <ReviewCheckpoint
                  key={`${snapshot.summary?.headSha}:${commitSha}`}
                  snapshot={snapshot}
                  files={pages.current}
                  filter={commitSha}
                  disabled={pages.busy || !!pages.error}
                  onFilter={setCommit}
                />
              )
            }
            commitSha={commitSha}
            commitAnchor={commitAnchor}
            count={fileCount}
            tree={tree}
            viewed={comparing && !files.length ? "" : viewed.label}
            onTree={() => setTree(!tree)}
            onCommit={() => setPicker(true)}
          />
        }
        renderSectionHeader={renderSectionHeader}
        renderItem={renderItem}
        ListFooterComponent={
          <PageControls
            page={comparing && !pages.current?.page?.stale ? undefined : pages.current?.page}
            busy={pages.busy}
            error={pages.error}
            previous={pages.previous}
            next={() => void pages.read(true)}
            retry={() => void pages.read(false, true)}
          />
        }
      />
      {pickerOpened.current && (
        <CommitFilter
          anchor={commitAnchor}
          open={picker}
          value={commitSha}
          supportsReview={comparing || pages.current?.reviewedSha !== undefined}
          pages={commits}
          onClose={() => setPicker(false)}
          onSelect={(sha) => {
            setCommit(sha);
            setPicker(false);
          }}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  fileHeader: { flexDirection: "row", alignItems: "center", gap: 8, borderBottomWidth: StyleSheet.hairlineWidth },
});
