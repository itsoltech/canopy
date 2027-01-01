import { useIsFocused, useLocalSearchParams } from "expo-router";
import { useLayoutEffect, useRef, useState, type ComponentRef } from "react";
import { Pressable, Text, View } from "react-native";
import type { ui } from "@canopy/contracts";
import { noteScopeLabel } from "@canopy/domain/memory-scopes";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { MemoryNoteFilters } from "./MemoryNoteFilters";
import { Button, EmptyState, Notice } from "../../ui/components";
import { Icon } from "../../ui/Icon";
import { useClock, useDateTime } from "./display";
import { useMemoryHabits } from "./memory-habits";
import { useMemoryNotes } from "./use-memory-notes";
import { useRevealSettingsView } from "./SettingsScroll";
import { SkeletonScope } from "../../ui/Skeleton";
import { font, useColors, useTypography } from "../../ui/theme";
import { MemoryHabits } from "./MemoryHabits";
import { MemoryNoteSheet } from "./MemoryNoteSheet";
import { SettingsActions, SettingsGroup, SettingsGroupHeader } from "./SettingsGroup";
import { SettingsSkeletonRows } from "./SettingsSkeleton";
import { SettingsTopics } from "./SettingsTopics";
import { DiscoveryHint } from "../explore/DiscoveryHint";

export function MemorySettings() {
  const notes = useMemoryNotes();
  const focused = useIsFocused();
  const habits = useMemoryHabits(focused);
  const { topic } = useLocalSearchParams<{ topic?: string }>();
  const picker = useRef<{ selectTopic(id: string): void }>(null);

  useLayoutEffect(() => {
    if (topic === "habits" || topic === "notes") picker.current?.selectTopic(topic);
  }, [topic]);

  return (
    <SettingsTopics
      ref={picker}
      defaultTopic={topic}
      topics={[
        { id: "notes", label: "Notes", content: <MemoryNotes notes={notes} /> },
        {
          id: "habits",
          label: "Habits",
          hidden: habits.data === null,
          content: <MemoryHabits resource={habits} onNotesChanged={notes.refresh} />,
        },
      ]}
    />
  );
}

function MemoryNotes({ notes }: { notes: ReturnType<typeof useMemoryNotes> }) {
  const [selected, setSelected] = useState<ui.MemoryNote>();
  const [wide, setWide] = useState(false);
  const { data, page, filters, filtered } = notes;
  const reveal = useRevealSettingsView();
  const results = useRef<ComponentRef<typeof View>>(null);
  const requestedPage = useRef<typeof filters | undefined>(undefined);
  useLayoutEffect(() => {
    if (requestedPage.current !== filters || !page.data?.notes.length) return;
    requestedPage.current = undefined;
    reveal(results.current);
  }, [page.data, reveal, filters]);

  function paginate(forward: boolean) {
    requestedPage.current = filters;
    notes.go(forward);
  }

  const loading = !data && !page.loaded && !page.error;
  const clock = useClock();
  const groups = new Map<string, ui.MemoryNote[]>();

  for (const note of data?.notes ?? []) {
    const day = note.updatedAt ? clock.day(timestampDate(note.updatedAt)) : "Unknown date";
    const list = groups.get(day);

    if (list) list.push(note);
    else groups.set(day, [note]);
  }

  return (
    <>
      {data === null ? (
        <Notice>Update Canopy on your gateway to manage memory notes.</Notice>
      ) : (
        <>
          {!selected && !page.error && data && data.notes.length > 0 && (
            <DiscoveryHint
              stage={2}
              text={
                filtered
                  ? "Open a matching note to see where agents can use it."
                  : "Choose a scope to narrow the list, or open a note to review it."
              }
            />
          )}
          <MemoryNoteFilters notes={notes} />
          {page.error ? (
            <View style={{ gap: 8 }}>
              <Notice error>Could not load notes. Check the connection.</Notice>
              <SettingsActions>
                {!data && notes.number > 1 && <Button title="Previous" onPress={() => paginate(false)} />}
                <Button title="Retry" busy={page.loading} onPress={() => void page.reload().catch(() => {})} />
              </SettingsActions>
            </View>
          ) : null}
          {loading && (
            <SkeletonScope loading>
              <SettingsGroup title="Notes">
                <SettingsSkeletonRows />
              </SettingsGroup>
            </SkeletonScope>
          )}
          {!!groups.size && (
            <View
              ref={results}
              collapsable={false}
              onLayout={(event) => setWide(event.nativeEvent.layout.width >= 608)}
              style={{ gap: 12 }}
            >
              <SettingsGroupHeader title="Notes by last update" />
              {Array.from(groups, ([day, items]) => (
                <SettingsGroup key={day} title={day}>
                  {items.map((note) => (
                    <NoteRow
                      key={note.id}
                      note={note}
                      query={filters.query}
                      wide={wide}
                      onPress={() => setSelected(note)}
                    />
                  ))}
                </SettingsGroup>
              ))}
            </View>
          )}
          {data && !data.notes.length && notes.number === 1 && !page.error && <MemoryEmpty notes={notes} />}
          {data && (notes.number > 1 || !!data.nextCursor) && (
            <SettingsActions>
              <PageNumber number={notes.number} />
              <Button title="Previous" disabled={page.loading || notes.number === 1} onPress={() => paginate(false)} />
              <Button title="Next" disabled={!data.nextCursor || page.loading} onPress={() => paginate(true)} />
            </SettingsActions>
          )}
        </>
      )}
      {selected && (
        <MemoryNoteSheet
          key={selected.id}
          note={selected}
          onClose={() => setSelected(undefined)}
          onChanged={notes.refresh}
        />
      )}
    </>
  );
}

function PageNumber({ number }: { number: number }) {
  const c = useColors();
  const type = useTypography();

  return (
    <Text accessibilityLiveRegion="polite" style={[type.meta, { color: c.muted }]}>
      Page {number}
    </Text>
  );
}

function NoteRow({
  note,
  query,
  wide,
  onPress,
}: {
  note: ui.MemoryNote;
  query: string;
  wide: boolean;
  onPress: () => void;
}) {
  const c = useColors();
  const type = useTypography();
  const date = useDateTime();

  const metadata = [
    note.pinned ? "Pinned" : "",
    noteScopeLabel(note),
    note.createdAt && `Created ${date(note.createdAt.seconds)}`,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={note.title}
      accessibilityValue={{ text: metadata }}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        minHeight: 44,
        gap: 8,
        backgroundColor: pressed ? c.pressed : "transparent",
      })}
    >
      <View
        style={{
          flex: 1,
          minWidth: 0,
          flexDirection: wide ? "row" : "column",
          alignItems: wide ? "center" : "stretch",
          gap: wide ? 12 : 3,
        }}
      >
        <View style={{ gap: 3, minWidth: 0, flex: wide ? 1 : undefined }}>
          <Text numberOfLines={2} style={[type.chrome, { color: c.text, fontFamily: font.medium }]}>
            {note.title}
          </Text>
          {(!!query || wide) && (
            <Text numberOfLines={2} style={[type.meta, { color: c.muted }]}>
              {matchingPreview(note, query)}
            </Text>
          )}
        </View>
        <Text
          numberOfLines={2}
          style={[
            type.meta,
            { color: c.muted, maxWidth: wide ? "33%" : undefined, textAlign: wide ? "right" : "left" },
          ]}
        >
          {metadata}
        </Text>
      </View>
      <Icon name="chevron-right" color={c.faint} />
    </Pressable>
  );
}

function matchingPreview(note: ui.MemoryNote, query: string) {
  const term = query.toLowerCase().replace(/\s+/g, " ");
  const body = note.body.replace(/\s+/g, " ");

  if (note.title.toLowerCase().includes(term)) return body;
  const at = body.toLowerCase().indexOf(term);

  if (at >= 0) return at > 24 ? `…${body.slice(at - 24)}` : body;
  const alias = note.aliases.find((value) => value.toLowerCase().includes(term));

  return alias ? `Alias · ${alias}` : body;
}

function MemoryEmpty({ notes }: { notes: ReturnType<typeof useMemoryNotes> }) {
  const { filtered, options } = notes;

  return (
    <>
      <DiscoveryHint
        stage={2}
        text={
          filtered
            ? options
              ? "Choose Clear filters to check all scopes."
              : "Choose Show all notes to check other scopes."
            : "Ask an agent or bot to remember a preference. Return here to check where it applies."
        }
      />
      <EmptyState
        title={filtered ? (options ? "No matching notes" : "No notes in this scope") : "No memory notes yet"}
        description={
          filtered
            ? options
              ? "Try a different search or clear the filters."
              : undefined
            : "Try asking “Remember that I prefer short summaries in English.”"
        }
        action={filtered && !options ? <Button title="Show all notes" onPress={notes.clear} /> : undefined}
      />
    </>
  );
}
