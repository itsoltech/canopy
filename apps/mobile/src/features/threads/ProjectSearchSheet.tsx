import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import type { ui } from "@canopy/contracts";
import { plural } from "@canopy/domain/humanize";
import { useAppearance } from "../../state/appearance";
import { getCurrentRoute } from "../../state/current-route";
import { useOverview } from "../../state/overview";
import { useOverviewThreadStore } from "../../state/overview-threads";
import { Button, Notice, Sheet } from "../../ui/components";
import { Checkbox } from "../../ui/Checkbox";
import { PickerSheet, SelectField } from "../../ui/Picker";
import { usePickerAnchor } from "../../ui/PickerPopover";
import { ProjectMark } from "../../ui/ProjectMark";
import { SearchField } from "../../ui/SearchField";
import { font, styles, useColors } from "../../ui/theme";
import { useDateTime } from "../settings/display";
import { ResearchThreadFilter } from "../navigation/ResearchThreadFilter";
import { useOpenProjectMessage } from "./project-message-jump";
import { useProjectMessages, useProjectSearchSupport } from "./useProjectMessages";

const layout = StyleSheet.create({
  content: {
    flex: 1,
    minHeight: 0,
    width: "100%",
    maxWidth: 600,
    alignSelf: "center",
    paddingHorizontal: 20,
    paddingTop: 12,
    gap: 12,
  },
  list: { paddingBottom: 20 },
  controls: { gap: 10, paddingBottom: 8 },
  result: { paddingVertical: 12, gap: 4, borderBottomWidth: StyleSheet.hairlineWidth },
  meta: { flexDirection: "row", flexWrap: "wrap", columnGap: 12, justifyContent: "space-between" },
});

export function ProjectSearchSheet({ onClose, initialQuery }: { onClose: () => void; initialQuery: string }) {
  const { sidebar } = useAppearance();
  const { supported, loading, retry } = useProjectSearchSupport();
  const { projects } = useOverview();
  const threads = useOverviewThreadStore();

  const [initialProjectId] = useState(() => {
    const filtered = projects.filter((p) => !p.nodeId && !p.archivedAt && sidebar.projectIds.includes(p.id));

    if (filtered.length === 1) return filtered[0]?.id;
    const { pathname, id } = getCurrentRoute();

    return pathname.startsWith("/thread/") ? threads.thread(id)?.projectId : undefined;
  });

  return (
    <Sheet visible title="Search project messages" onClose={onClose} scroll={false}>
      {supported ? (
        <MessageSearch initialQuery={initialQuery}>
          {(query) => <ProjectMessageResults initialProjectId={initialProjectId} query={query} onClose={onClose} />}
        </MessageSearch>
      ) : (
        <View style={layout.content}>
          {loading ? (
            <Notice>Loading search…</Notice>
          ) : supported === false ? (
            <Notice>Update Canopy on the paired computer to search project messages.</Notice>
          ) : (
            <>
              <Notice error>Could not load search.</Notice>
              <Button title="Retry" onPress={() => void retry()} variant="ghost" />
            </>
          )}
        </View>
      )}
    </Sheet>
  );
}

export function MessageSearch({
  initialQuery = "",
  children,
}: {
  initialQuery?: string;
  children: (query: string) => ReactNode;
}) {
  const [query, setQuery] = useState(initialQuery);

  return (
    <View style={layout.content}>
      <SearchField label="Search messages" value={query} onChange={setQuery} />
      {children(query)}
    </View>
  );
}

function ProjectSelect({
  projects,
  project,
  onSelect,
}: {
  projects: ui.Project[];
  project: ui.Project | undefined;
  onSelect: (id: string) => void;
}) {
  const anchor = usePickerAnchor();
  const [open, setOpen] = useState(false);

  const duplicated = useMemo(() => {
    const names = new Set<string>();
    const repeated = new Set<string>();

    for (const project of projects) {
      if (names.has(project.name)) repeated.add(project.name);
      names.add(project.name);
    }

    return repeated;
  }, [projects]);

  return (
    <>
      <SelectField
        ref={anchor}
        hideLabel
        label="Project"
        value={project?.name || "Choose a project"}
        leading={project && <ProjectMark project={project} />}
        onPress={() => setOpen(true)}
        expanded={open}
      />
      <PickerSheet<string>
        anchor={anchor}
        title="Choose a project"
        visible={open}
        onClose={() => setOpen(false)}
        onSelect={onSelect}
        value={project?.id}
        search={projects.length > 6 ? "Search projects" : undefined}
        sections={[
          {
            options: open
              ? projects.map((p) => ({
                  value: p.id,
                  label: p.name,
                  leading: <ProjectMark project={p} />,
                  wrapLabel: true,
                  description: duplicated.has(p.name)
                    ? p.workspaces.map((w) => w.rootPath || w.label).join(" · ")
                    : undefined,
                }))
              : [],
          },
        ]}
      />
    </>
  );
}

const ProjectHit = memo(function ProjectHit({
  hit,
  choose,
}: {
  hit: ui.ProjectMessageMatch;
  choose: (hit: ui.ProjectMessageMatch) => void;
}) {
  const c = useColors();
  const date = useDateTime();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint="Open this message in its thread"
      onPress={() => choose(hit)}
      style={({ pressed }) => [
        layout.result,
        { borderColor: c.line, backgroundColor: pressed ? c.pressed : undefined },
      ]}
    >
      <View style={styles.row}>
        <Text numberOfLines={2} style={[styles.label, styles.fill, { color: c.text }]}>
          {hit.threadTitle || "Untitled"}
        </Text>
        {hit.archived && <Text style={[styles.caption, { color: c.muted }]}>Archived</Text>}
      </View>
      <View style={layout.meta}>
        <Text style={[styles.meta, { color: c.muted }]}>{hit.agent ? "Agent" : "You"}</Text>
        <Text style={[styles.meta, { color: c.muted }]}>{date(hit.occurredAt?.seconds)}</Text>
      </View>
      <Text style={[styles.body, { color: c.body }]}>
        {hit.before}
        <Text style={{ backgroundColor: c.softAccent, fontFamily: font.semibold, textDecorationLine: "underline" }}>
          {hit.match}
        </Text>
        {hit.after}
      </Text>
    </Pressable>
  );
});

function searchStatus(page: ReturnType<typeof useProjectMessages>) {
  if (page.tooLong) return "Use 256 characters or fewer.";

  if (!page.scope) return "";

  if (page.loading) return page.matches.length ? "Loading more messages…" : "Searching messages…";

  if (!page.matches.length) return page.failed ? "" : "No matching messages";
  const count = plural(page.matches.length, "message");

  return page.more ? `Showing ${count}` : count;
}

const messageKey = (hit: ui.ProjectMessageMatch) => `${hit.sourceThreadId}:${hit.turnId}:${hit.itemId}`;

export function ProjectMessageResults({
  initialProjectId,
  query,
  onClose,
}: {
  initialProjectId: string | undefined;
  query: string;
  onClose: () => void;
}) {
  const c = useColors();
  const { projects, computers } = useOverview();
  const local = useMemo(() => projects.filter((p) => !p.nodeId && !p.archivedAt), [projects]);

  const [selected, setSelected] = useState(
    () =>
      local.find((p) => p.id === initialProjectId)?.id ?? local.find((p) => p.kind !== "scratch")?.id ?? local[0]?.id,
  );

  const project = local.find((p) => p.id === selected);
  const [archived, setArchived] = useState(false);
  const page = useProjectMessages(project?.id ?? "", query, archived);
  const status = searchStatus(page);
  const list = useRef<FlatList<ui.ProjectMessageMatch>>(null);
  const choose = useOpenProjectMessage(onClose);

  const renderItem = useCallback(
    ({ item }: { item: ui.ProjectMessageMatch }) => <ProjectHit hit={item} choose={choose} />,
    [choose],
  );

  useEffect(() => {
    list.current?.scrollToOffset({ offset: 0, animated: false });
  }, [page.scope]);

  if (!local.length) return <Notice>No projects on the paired computer</Notice>;

  return (
    <FlatList
      ref={list}
      data={page.matches}
      renderItem={renderItem}
      keyExtractor={messageKey}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={layout.list}
      initialNumToRender={6}
      maxToRenderPerBatch={6}
      windowSize={5}
      ListHeaderComponent={
        <View style={layout.controls}>
          <ProjectSelect projects={local} project={project} onSelect={setSelected} />
          <View>
            <Checkbox checked={archived} onChange={setArchived} label="Include archived threads" />
            <ResearchThreadFilter />
            {!!computers.length && (
              <Text style={[styles.meta, { color: c.muted }]}>
                Search includes threads on the paired computer only.
              </Text>
            )}
          </View>
          {!!status && (
            <Text accessibilityLiveRegion="polite" style={[styles.meta, { color: c.muted }]}>
              {status}
            </Text>
          )}
        </View>
      }
      ListFooterComponent={
        page.failed || page.more ? (
          <View style={{ gap: 8, paddingTop: 8 }}>
            {page.failed && <Notice error>Could not search messages.</Notice>}
            <Button
              title={page.failed ? "Retry" : "Load more"}
              onPress={page.load}
              disabled={page.loading}
              variant="ghost"
            />
          </View>
        ) : undefined
      }
    />
  );
}
