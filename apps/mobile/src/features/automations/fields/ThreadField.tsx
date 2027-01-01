import { useEffect, useMemo, useState } from "react";
import { FlatList, StyleSheet, View } from "react-native";
import { ArchivedThreadsPager, type ArchivedPageState } from "@canopy/client-state/archived-threads";
import { visibleInThreadList } from "@canopy/client-state/sidebar-threads";
import type { ui } from "@canopy/contracts";
import { isEntityId, splitId } from "@canopy/domain/computers";
import { byActivity } from "@canopy/domain/thread-activity";
import { useOverview } from "../../../state/overview";
import { useOverviewThread, useOverviewThreads } from "../../../state/overview-threads";
import { useSession } from "../../../state/session";
import { Button, Notice, Segmented, Sheet } from "../../../ui/components";
import { PickerRow, SelectField } from "../../../ui/Picker";
import { SearchField } from "../../../ui/SearchField";
import { useDevicePreferences } from "../../settings/device-preferences";

interface Props {
  archived: boolean;
  value: string;
  onChange: (id: string) => void;
}

function local(thread: ui.Thread | undefined): thread is ui.Thread {
  return (
    !!thread && !thread.nodeId && !thread.deletedAt && !thread.spawnedByAgent && thread.interactionRoute !== "parent"
  );
}

function useThreadDetails() {
  const { projects, workers } = useOverview();

  return useMemo(() => {
    const names = new Map(projects.map((project) => [project.id, project.name]));
    const hosts = new Map(workers.map((worker) => [worker.id, worker.name]));

    return (thread: ui.Thread) =>
      [names.get(thread.projectId), hosts.get(thread.workerId), thread.id.slice(-8)].filter(Boolean).join(" · ");
  }, [projects, workers]);
}

// A saved target may be archived and outside the pages opened in the sidebar.
function useSavedThread(value: string, picked: ui.Thread | undefined) {
  const current = useOverviewThread(value) ?? (picked?.id === value ? picked : undefined);
  const { client, active, online } = useSession();
  const { loaded } = useOverview();

  const api =
    active && online && loaded && !current && isEntityId(value) && !splitId(value).node ? client?.api : undefined;

  const [lookup, setLookup] = useState<{ value: string; thread?: ui.Thread }>();

  useEffect(() => {
    if (!api) return;
    const controller = new AbortController();
    const { signal } = controller;

    void api.getThread({ threadId: value }, { signal, timeoutMs: 12_000 }).then(
      (response) => {
        if (!signal.aborted) setLookup({ value, thread: response.thread });
      },
      () => {
        if (!signal.aborted) setLookup({ value });
      },
    );

    return () => controller.abort();
  }, [api, value]);

  const saved = lookup?.value === value ? lookup : undefined;
  const thread = current ?? saved?.thread;

  return { selected: local(thread) ? thread : undefined, pending: !!value && (!loaded || (!!api && !saved)) };
}

export function ThreadField({ archived, value, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<ui.Thread>();
  const { selected, pending } = useSavedThread(value, picked);
  const detail = useThreadDetails();

  return (
    <>
      <SelectField
        label="Thread"
        value={
          selected
            ? selected.title || "Untitled thread"
            : pending
              ? "Loading thread…"
              : value
                ? "Choose another thread"
                : "Choose a thread"
        }
        expanded={open}
        onPress={() => setOpen(true)}
      />
      {selected ? (
        <Notice>{[selected.status === "archived" && "Archived", detail(selected)].filter(Boolean).join(" · ")}</Notice>
      ) : value && !pending ? (
        <Notice>This thread is unavailable. Choose a local thread.</Notice>
      ) : null}
      <Sheet title="Choose a thread" visible={open} onClose={() => setOpen(false)} scroll={false}>
        <ThreadList
          archived={archived}
          value={value}
          onSelect={(thread) => {
            setOpen(false);
            setPicked(thread);
            onChange(thread.id);
          }}
        />
      </Sheet>
    </>
  );
}

function useArchive(enabled: boolean, query: string, includeAutoresearch: boolean) {
  const { client, active, online, epoch } = useSession();
  const { workers, loaded } = useOverview();

  const workerKey = useMemo(
    () =>
      workers
        .filter((w) => !w.nodeId)
        .map((w) => w.id)
        .join(","),
    [workers],
  );

  const api = enabled && loaded && active && online ? client?.api : undefined;
  const [attempt, setAttempt] = useState(0);
  const search = query.trim();

  const source = useMemo(
    () => ({ api, workerKey, search, epoch, includeAutoresearch }),
    [api, workerKey, search, epoch, includeAutoresearch],
  );

  const [result, setResult] = useState<{
    source: typeof source;
    page: ArchivedPageState;
    pager: ArchivedThreadsPager;
  }>();

  useEffect(() => {
    const { api, workerKey, search, includeAutoresearch } = source;

    if (!api) return;

    const pager = new ArchivedThreadsPager(
      (request, signal) => api.listArchivedThreads(request, { signal, timeoutMs: 15_000 }),
      (page) => setResult({ source, page, pager }),
    );

    const filter = {
      query: search,
      projectIds: [],
      workerIds: workerKey ? workerKey.split(",") : [],
      includeAutoresearch,
    };

    const timer = setTimeout(() => void pager.refresh(filter, true), search ? 250 : 0);

    return () => {
      clearTimeout(timer);
      pager.dispose();
    };
  }, [source, attempt]);

  const current = result?.source === source ? result : undefined;

  return {
    page: current?.page,
    offline: !online || !client,
    retry: () => setAttempt((next) => next + 1),
    more: () => void current?.pager.more(),
  };
}

function ThreadList({
  archived,
  value,
  onSelect,
}: Omit<Props, "onChange"> & { onSelect: (thread: ui.Thread) => void }) {
  const [scope, setScope] = useState(archived ? "archived" : "active");
  const [query, setQuery] = useState("");
  const threads = useOverviewThreads();
  const detail = useThreadDetails();
  const inArchive = scope === "archived";
  const { includeAutoresearch } = useDevicePreferences().view;
  const { page, retry, more, offline } = useArchive(inArchive, query, includeAutoresearch);

  const items = useMemo(() => {
    if (!inArchive)
      return threads
        .filter(
          (thread) => local(thread) && thread.status !== "archived" && visibleInThreadList(thread, includeAutoresearch),
        )
        .sort(byActivity);

    if (!page) return [];
    const live = new Map(threads.map((thread) => [thread.id, thread]));

    return [...page.threads, ...page.sideThreads].flatMap((row) => {
      const current = live.get(row.id) ?? row;

      return local(current) &&
        current.status === "archived" &&
        current.archivedBy !== "cascade" &&
        visibleInThreadList(current, includeAutoresearch)
        ? [current]
        : [];
    });
  }, [inArchive, threads, page, includeAutoresearch]);

  const search = query.toLowerCase().trim();

  const rows = useMemo(
    () =>
      search && !inArchive
        ? items.filter((thread) => (thread.title + " " + detail(thread)).toLowerCase().includes(search))
        : items,
    [items, inArchive, search, detail],
  );

  return (
    <>
      <View style={styles.header}>
        <Segmented
          options={[
            { value: "active", label: "Active" },
            { value: "archived", label: "Archived" },
          ]}
          value={scope}
          onChange={setScope}
        />
        <SearchField label="Search threads" value={query} onChange={setQuery} />
      </View>
      <FlatList
        key={scope}
        data={rows}
        keyExtractor={(item) => item.id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.list}
        renderItem={({ item }) => (
          <PickerRow
            option={{
              label: item.title || "Untitled thread",
              description: detail(item),
              value: item.id,
              wrapLabel: true,
            }}
            selected={item.id === value}
            checkable="radio"
            onPress={() => onSelect(item)}
          />
        )}
        ListEmptyComponent={
          page?.error ? undefined : (
            <View style={styles.inset}>
              <Notice>
                {inArchive && offline
                  ? "Reconnect to search archived threads."
                  : inArchive && !page?.loaded
                    ? "Loading archived threads…"
                    : search
                      ? "No matching threads"
                      : inArchive
                        ? "No archived threads"
                        : "No active threads"}
              </Notice>
            </View>
          )
        }
        ListFooterComponent={
          page?.error ? (
            <View style={styles.inset}>
              <Notice>Canopy couldn’t load archived threads.</Notice>
              <Button title="Try again" onPress={retry} />
            </View>
          ) : page?.nextPageToken ? (
            <Button title="Load more threads" busy={page.loading} onPress={more} />
          ) : undefined
        }
      />
    </>
  );
}

const styles = StyleSheet.create({
  header: { gap: 12, paddingVertical: 12, paddingHorizontal: 20 },
  list: { paddingHorizontal: 12, paddingBottom: 16 },
  inset: { padding: 8, gap: 8 },
});
