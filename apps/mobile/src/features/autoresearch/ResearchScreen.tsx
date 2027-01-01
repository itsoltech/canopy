import { maxResearchRounds, type ResearchRun, type ResearchSummary } from "@canopy/domain/autoresearch";
import { roundLabel, stopLabel } from "@canopy/ui/autoresearch";
import { isUuid } from "@canopy/domain/humanize";
import { isString } from "@canopy/domain/json";
import { statusLook } from "@canopy/domain/status-look";
import { router, useIsFocused, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState, useSyncExternalStore, type ComponentRef } from "react";
import { Pressable, StyleSheet, Text, View, type ScrollView } from "react-native";
import { useSession } from "../../state/session";
import { Badge } from "../../ui/Badge";
import { Button, EmptyState, IconButton, Notice, ScreenHeader } from "../../ui/components";
import { KeyboardViewport } from "../../ui/KeyboardViewport";
import { Icon } from "../../ui/Icon";
import { ScreenFrame } from "../../ui/ScreenFrame";
import { ScreenScroll } from "../../ui/ScreenScroll";
import { SearchField } from "../../ui/SearchField";
import { ListSkeleton } from "../../ui/Skeleton";
import { styles, useColors, useTypography, weightedFont } from "../../ui/theme";
import { useCloneSource, useResearchRequest, useResearchHistory, useResearchRun } from "./resource";
import { useOpenRunHistory } from "./navigation";
import { Pager } from "./Pager";
import { NewRun } from "./setup/NewRun";
import { restoreDraft, type RunDraft } from "./setup/config";
import { draftsFor, ResearchDraft } from "./setup/drafts";
import { DiscardDraft, Drafts, useDrafts } from "./Drafts";
import { RunDetail } from "./RunDetail";

export function ResearchScreen() {
  const { queries } = useSession();

  const { run, create, clone, trial, reuse, draft } = useLocalSearchParams<{
    run?: string;
    draft?: string;
    create?: string;
    clone?: string;
    trial?: string;
    reuse?: string;
  }>();

  if (isString(run) && isUuid(run)) return <RunScreen key={run} id={run} />;

  if (create === "1") {
    const book = draftsFor(queries);

    if (clone === undefined && trial === undefined && reuse === undefined)
      return <DraftScreen key={book.key + draft} id={draft} />;

    const selection = trial ?? reuse;

    if (
      !isString(clone) ||
      !isUuid(clone) ||
      (trial !== undefined && reuse !== undefined) ||
      (selection !== undefined &&
        reuse !== "-1" &&
        (!isString(selection) || !/^\d+$/.test(selection) || Number(selection) > maxResearchRounds))
    )
      return <InvalidClone files={reuse !== undefined} />;

    return (
      <CloneScreen
        key={[book.key, clone, trial, reuse].join("/")}
        id={clone}
        index={selection === undefined ? undefined : Number(selection)}
        files={reuse !== undefined}
      />
    );
  }

  return <HistoryScreen />;
}

function startDraft() {
  router.push({ pathname: "/autoresearch", params: { create: "1" } });
}

function ReadState({
  error,
  refresh,
  loading,
  missing,
}: {
  error: string;
  refresh: () => void;
  loading: boolean;
  missing: boolean;
}) {
  const history = useOpenRunHistory();

  if (missing)
    return (
      <View style={layout.block}>
        <Notice error>This run is no longer available.</Notice>
        <Button title="Open run history" onPress={history} />
      </View>
    );

  if (!error) return <ListSkeleton />;

  return (
    <View style={layout.block}>
      <Notice error>{error}</Notice>
      <Button title="Retry" busy={loading} onPress={refresh} />
    </View>
  );
}

function useHistoryPages(drafting: boolean) {
  const [pages, setPages] = useState<string[]>();
  const depth = pages?.length ?? 0;
  const history = useResearchHistory(drafting, pages?.at(-1));
  const next = history.data?.next;

  const pager = (!!next || depth > 0) && (
    <Pager
      label={`${drafting ? "Run history · " : ""}Page ${(depth + 1).toLocaleString()}`}
      previous={pages?.length ? () => setPages(pages.slice(0, -1)) : undefined}
      next={next ? () => setPages([...(pages ?? []), next]) : undefined}
    />
  );

  return { history, pager, depth };
}

function InvalidClone({ files }: { files?: boolean }) {
  const history = useOpenRunHistory();

  return (
    <ScreenFrame fullWindow header={<ScreenHeader title="New run" subtitle="Autoresearch" />}>
      <ScreenScroll>
        <Notice error>
          {files
            ? "Canopy couldn’t find these files. Choose saved inputs or outputs from an experiment."
            : "Canopy couldn’t find this starting point. Choose a finished trial from an experiment."}
        </Notice>
        <Button title="Open run history" onPress={history} />
      </ScreenScroll>
    </ScreenFrame>
  );
}

function cloneDraft(run: ResearchRun, branch?: RunDraft["branch"]) {
  const draft = restoreDraft(run.config, branch);
  const inputs = run.config.fleet?.inputs;

  if (!inputs?.length || !draft.fleet.reuse.length) return draft;

  // This run keeps its own input versions, even after the original source disappears.
  const reuse = draft.fleet.reuse.map((ref) =>
    inputs.some(({ path }) => path === ref.path) ? { runId: run.id, index: -1, path: ref.path } : ref,
  );

  return { ...draft, fleet: { ...draft.fleet, reuse } };
}

function CloneScreen({ id, index, files }: { id: string; index?: number; files: boolean }) {
  const source = useCloneSource(id, index, files);
  // Once loaded, a copy can still be edited if the source is removed on another device.
  const [copy, setCopy] = useState<ResearchRun>();
  const run = copy ?? source.data;

  if (run && !copy) setCopy(run);

  if (!run)
    return (
      <ScreenFrame fullWindow header={<ScreenHeader title="New run" subtitle="Autoresearch" />}>
        <ScreenScroll>
          <ReadState {...source} />
        </ScreenScroll>
      </ScreenFrame>
    );

  if (index === undefined) return <DraftScreen initial={cloneDraft(run)} />;

  const trial = run.trials.find((item) => item.index === index && item.decision !== "pending");

  if (!run.revision || run.config.mode !== "measure" || run.config.scenarioPath || (index !== -1 && !trial))
    return <InvalidClone files={files} />;

  if (!files) return <DraftScreen initial={cloneDraft(run, { id, index, revision: run.revision })} />;

  const assets = index === -1 ? run.config.fleet?.inputs : trial?.artifacts;

  if (!assets?.length) return <InvalidClone files />;
  const initial = restoreDraft(run.config);
  const reuse = assets.map(({ path }) => ({ runId: id, index, path }));

  return <DraftScreen initial={{ ...initial, fleet: { ...initial.fleet, enabled: true, dataPaths: "", reuse } }} />;
}

function DraftScreen({ initial, id }: { initial?: RunDraft; id?: string }) {
  const { queries } = useSession();
  const book = draftsFor(queries);
  const [session] = useState(() => (id === undefined ? new ResearchDraft(book, initial) : book.entries.get(id)));
  const history = useOpenRunHistory();

  if (session) return <DraftEditor session={session} />;

  return (
    <ScreenFrame fullWindow header={<ScreenHeader title="New run" subtitle="Autoresearch" />}>
      <ScreenScroll>
        <Notice error>This draft is no longer available.</Notice>
        <Button title="Open run history" onPress={history} />
      </ScreenScroll>
    </ScreenFrame>
  );
}

function DraftEditor({ session }: { session: ResearchDraft }) {
  const { history, pager } = useHistoryPages(true);
  const request = useResearchRequest();
  const { online } = useSession();
  const focused = useIsFocused();
  const openHistory = useOpenRunHistory();
  const { fields, editing, starting, error, closed, run } = useSyncExternalStore(session.subscribe, session.getSetup);
  useEffect(() => session.save(), [session]);
  useEffect(() => {
    if (!closed || !focused) return;

    if (run) router.replace({ pathname: "/autoresearch", params: { run } });
    else openHistory();
  }, [closed, focused, run, openHistory]);

  return (
    <ScreenFrame
      fullWindow
      header={
        <ScreenHeader
          title={editing ? "Edit setup" : "New run"}
          subtitle="Autoresearch"
          right={<DiscardDraft session={session} />}
        />
      }
    >
      {!closed && (
        <NewRun
          session={session}
          draft={fields}
          editing={editing}
          runs={history.data?.runs ?? []}
          cachePager={
            <>
              {pager}
              {history.error ? <ReadState {...history} /> : !history.data && <Notice>Loading runs…</Notice>}
            </>
          }
          busy={starting}
          error={error}
          onStart={(config) => {
            if (online && focused && session.getSetup().fields === fields) void session.start(request, config);
          }}
        />
      )}
    </ScreenFrame>
  );
}

function RunScreen({ id }: { id: string }) {
  const read = useResearchRun(id);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);

  return (
    <ScreenFrame
      fullWindow
      header={
        <ScreenHeader title="Autoresearch" right={<IconButton label="New run" icon="plus" onPress={startDraft} />} />
      }
    >
      <KeyboardViewport>
        <ScreenScroll
          scrollViewRef={scroll}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={layout.scroll}
        >
          {read.error || !read.data ? <ReadState {...read} /> : null}
          {read.data && <RunDetail run={read.data} scroll={scroll} />}
        </ScreenScroll>
      </KeyboardViewport>
    </ScreenFrame>
  );
}

function HistoryScreen() {
  const { history, pager, depth } = useHistoryPages(false);
  const drafts = useDrafts();
  const create = <Button icon="plus" title="New run" variant="primary" onPress={startDraft} />;
  const [query, setQuery] = useState("");
  const all = history.data?.runs;
  const paged = !!pager;
  const needle = query.trim().toLowerCase();

  const results = all?.filter(({ config, workerName }) =>
    [config.question, config.metric, workerName].some((value) => value.toLowerCase().includes(needle)),
  );

  return (
    <ScreenFrame
      fullWindow
      header={
        <ScreenHeader
          title="Autoresearch"
          right={
            <IconButton
              icon="arrow-path"
              label="Refresh run history"
              onPress={history.refresh}
              disabled={history.loading}
            />
          }
        />
      }
    >
      <ScreenScroll key={depth} keyboardShouldPersistTaps="handled" contentContainerStyle={layout.scroll}>
        {!!drafts.length && <Drafts entries={drafts} action={create} />}
        {!drafts.length && !all && !!history.error && create}
        {history.error || !all ? <ReadState {...history} /> : null}
        {pager}
        {all && (all.length || paged) ? (
          <>
            <View style={[styles.row, layout.row]}>
              <View style={styles.fill}>
                <SearchField value={query} onChange={setQuery} label={paged ? "Search this page" : "Search runs"} />
              </View>
              {!drafts.length && create}
            </View>
            {results?.length ? (
              <View>
                {results.map((item) => (
                  <RunRow key={item.id} run={item} />
                ))}
                {results.length > 5 && pager}
              </View>
            ) : (
              <EmptyState
                title="No matching runs"
                description={
                  paged
                    ? "Try another page or search for a different question, metric or worker."
                    : "Try a different question, metric or worker."
                }
              />
            )}
          </>
        ) : (
          !drafts.length &&
          all && (
            <EmptyState
              title="Start your first run"
              icon="flask"
              description="Check a question against web sources or measure a change with an evaluator."
              action={create}
            />
          )
        )}
      </ScreenScroll>
    </ScreenFrame>
  );
}

function RunRow({ run }: { run: ResearchSummary }) {
  const c = useColors();
  const type = useTypography();
  const measured = run.config.mode === "measure";
  const status = statusLook(run.status);

  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push({ pathname: "/autoresearch", params: { run: run.id } })}
      style={({ pressed }) => [layout.item, { borderColor: c.line }, pressed && { backgroundColor: c.pressed }]}
    >
      <View style={[styles.row, layout.block]}>
        <Icon name={measured ? "flask" : "globe-alt"} color={measured ? c.agent : c.sky} />
        <Text style={[type.small, styles.fill, { color: c.muted }]} numberOfLines={1}>
          {run.config.scenarioPath
            ? "Scenario file · " + run.config.metric
            : measured
              ? run.config.metric
              : "Web sources"}
        </Text>
        <Badge tone={status.tone} dot>
          {status.label}
        </Badge>
      </View>
      <Text numberOfLines={3} style={[type.body, weightedFont(type.body.fontFamily, "semibold"), { color: c.text }]}>
        {run.config.question}
      </Text>
      <View style={[styles.row, layout.block]}>
        <Text style={[type.meta, styles.fill, { color: c.muted }]}>
          {[roundLabel(run), stopLabel(run), run.workerName, new Date(run.createdAt).toLocaleString()]
            .filter(Boolean)
            .join(" · ")}
        </Text>
        <Icon name="chevron-right" color={c.icon} />
      </View>
    </Pressable>
  );
}

const layout = StyleSheet.create({
  scroll: { gap: 16, maxWidth: 820 },
  block: { gap: 8 },
  row: { gap: 12 },
  item: { gap: 6, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth },
});
