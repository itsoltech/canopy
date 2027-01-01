import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { Button, IconButton, Sheet } from "../../ui/components";
import { PickerSheet, SelectField } from "../../ui/Picker";
import { SearchField } from "../../ui/SearchField";
import { styles, useColors } from "../../ui/theme";
import { changeFilter } from "./tracker-filters";
import { DiscoveryHint } from "../explore/DiscoveryHint";
import { defaults, type Field, type Filters, type Tracker } from "./tracker-data";
import type { Feed } from "./useTracker";

interface Choice {
  value: string;
  label: string;
}

interface Filter {
  field: Field;
  label: string;
  options: Choice[];
}

const choices = (labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => ({ value, label }));
const states = { open: "Open", closed: "Closed", all: "All" };
const people = { "": "Anyone", me: "Me", unassigned: "Unassigned" };

const involvement = {
  "": "Anyone",
  assigned: "Assigned to me",
  review_requested: "To review",
  authored: "Created by me",
  any_mine: "Involving me",
};

const reviews = {
  "": "Any review",
  approved: "Approved",
  changes_requested: "Changes requested",
  review_required: "Review required",
  none: "No review",
  unknown: "Unknown",
};

const checks = {
  "": "Any result",
  success: "Passed",
  failure: "Failed",
  error: "Error",
  pending: "Pending",
  expected: "Expected",
  none: "No checks",
  unknown: "Unknown",
};

function fields(kind: Tracker, feed: Feed, filters: Filters) {
  const advanced = feed.version >= 2;
  const issues = kind === "Issues";

  const list: Filter[] = [
    {
      field: "state",
      label: "State",
      options: choices(
        issues ? states : { open: "Open", draft: "Drafts", merged: "Merged", closed: "Closed", all: "All" },
      ),
    },
  ];

  const add = (field: Field, label: string, values: Record<string, string>) => {
    if (advanced || filters[field]) list.push({ field, label, options: choices(values) });
  };

  if (issues) {
    list.push({ field: "assignee", label: "Assignee", options: choices(people) });
    add("author", "Author", { "": "Anyone", me: "Created by me" });
    add("provider", "Tracker", { "": "All trackers", github: "GitHub", linear: "Linear", atlassian: "Jira" });

    const accounts = new Map(
      feed.accounts.flatMap(({ label, account }) => (account ? [[account.sourceId, label] as const] : [])),
    );

    if (accounts.size || filters.sourceId)
      list.push({
        field: "sourceId",
        label: "Account",
        options: [{ value: "", label: "All accounts" }, ...uniqueOptions(accounts)],
      });
  } else {
    add("involvement", "Involvement", involvement);
    add("reviewStatus", "Review", reviews);
    add("checksStatus", "Checks", checks);
    add("linkedOnly", "Threads", { "": "All pull requests", linked: "Linked to a thread" });
  }

  const projects = new Map(
    feed.projects.filter((p) => !p.archivedAt && p.kind !== "scratch").map((p) => [p.id, p.name]),
  );

  if (projects.size || filters.projectId)
    list.push({
      field: "projectId",
      label: "Project",
      options: [{ value: "", label: "All projects" }, ...uniqueOptions(projects)],
    });
  const repos = [...new Set(feed.pages.flatMap((p) => p.repositories))].sort();

  if ((advanced && repos.length) || filters.repository)
    list.push({
      field: "repository",
      label: "Repository",
      options: [{ label: "All repositories", value: "" }, ...repos.map((value) => ({ value, label: value }))],
    });

  return list;
}

function uniqueOptions(labels: Map<string, string>) {
  const seen = new Set<string>();
  const duplicate = new Set<string>();

  for (const label of labels.values()) {
    if (seen.has(label)) duplicate.add(label);
    seen.add(label);
  }

  return [...labels].map(([value, label]) => ({
    value,
    label: duplicate.has(label) ? label + " · " + value : label,
    wrapLabel: duplicate.has(label),
  }));
}

function FiltersSheet({
  kind,
  feed,
  initial,
  close,
}: {
  kind: Tracker;
  feed: Feed;
  initial: Filters;
  close: () => void;
}) {
  const [values, setValues] = useState(initial);
  const [picker, setPicker] = useState<Filter>();

  return (
    <Sheet
      visible
      title="Filters"
      onClose={close}
      footer={
        <View style={styles.row}>
          <Button title="Clear filters" variant="ghost" onPress={() => setValues(defaults)} />
          <Button
            title="Apply"
            variant="primary"
            style={{ flex: 1 }}
            onPress={() => {
              feed.apply(values);
              close();
            }}
          />
        </View>
      }
    >
      {kind === "Pull requests" && (
        <DiscoveryHint stage={2} text="Choose a state, then Apply. All includes closed and merged pull requests." />
      )}
      {fields(kind, feed, values).map((o) => (
        <SelectField
          key={o.field}
          label={o.label}
          value={
            o.options.find((c) => c.value === values[o.field])?.label ??
            (o.field === "repository" ? values.repository : "Unavailable")
          }
          onPress={() => setPicker(o)}
        />
      ))}
      {picker && (
        <PickerSheet
          visible
          title={picker.label}
          value={values[picker.field]}
          sections={[{ options: picker.options }]}
          {...(picker.options.length > 8 && { search: "Search options" })}
          onSelect={(value) => setValues(changeFilter(values, picker.field, value, feed.projects, feed.accounts))}
          onClose={() => setPicker(undefined)}
        />
      )}
    </Sheet>
  );
}

interface Shortcut extends Choice {
  field: Field;
}

const issues: Shortcut[] = [
  { field: "assignee", value: "me", label: "Assigned to me" },
  { field: "assignee", value: "unassigned", label: "Unassigned" },
  { field: "author", value: "me", label: "By me" },
];

const pulls: Shortcut[] = [
  { field: "involvement", value: "assigned", label: "Assigned to me" },
  { field: "involvement", value: "review_requested", label: "To review" },
  { field: "involvement", value: "authored", label: "By me" },
];

function Search({ kind, onSearch, query }: { kind: Tracker; onSearch: (value: string) => void; query: string }) {
  const [text, setText] = useState(query);
  useEffect(() => {
    const timer = setTimeout(() => onSearch(text.trim()), 250);

    return () => clearTimeout(timer);
  }, [text, onSearch]);

  return (
    <SearchField
      style={{ flex: 1, minWidth: 0 }}
      label={`Search ${kind.toLowerCase()}`}
      value={text}
      onChange={(value) => setText(value.slice(0, 256))}
    />
  );
}

export function TrackerToolbar({ kind, feed }: { kind: Tracker; feed: Feed }) {
  const c = useColors();
  const [open, setOpen] = useState(false);
  const f = feed.filters ?? defaults;
  const count = Object.entries(f).filter(([field, value]) => (field === "state" ? value !== "open" : !!value)).length;
  const quick = kind === "Issues" ? issues : pulls;
  const initial = feed.version >= 2 ? quick : quick.filter((o) => o.field === "assignee");

  const active = count
    ? fields(kind, feed, f).flatMap(({ field, label, options }) => {
        const value = f[field];

        if (value === defaults[field] || initial.some((o) => o.field === field && o.value === value)) return [];

        return [{ field, value, label: options.find((o) => o.value === value)?.label || label }];
      })
    : [];

  const shortcuts = [...initial, ...active];

  return (
    <View style={{ paddingHorizontal: 12, paddingBottom: 6, gap: 4 }}>
      <View style={[styles.row, { gap: 4 }]}>
        <Search kind={kind} query={feed.query} onSearch={feed.setQuery} />
        <IconButton
          icon="funnel"
          label={`Choose filters, ${count} active`}
          disabled={!feed.filters}
          color={count ? c.accent : c.icon}
          onPress={() => setOpen(true)}
        />
        <IconButton icon="arrow-path" label="Refresh" busy={feed.refreshing} onPress={feed.refresh} />
      </View>
      {(!!shortcuts.length || !!count) && (
        <View style={[styles.row, { gap: 4 }]}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={[styles.row, { gap: 6 }]}
          >
            {shortcuts.map((o) => {
              const selected = o.value === f[o.field];

              return (
                <Pressable
                  key={o.field + o.value}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={selected ? "Remove filter " + o.label : o.label}
                  disabled={!feed.filters}
                  onPress={() => feed.apply({ ...f, [o.field]: selected ? defaults[o.field] : o.value })}
                  style={{ minHeight: 44, justifyContent: "center" }}
                >
                  {({ pressed }) => (
                    <View
                      style={[
                        styles.row,
                        {
                          maxWidth: 220,
                          gap: 4,
                          paddingHorizontal: 10,
                          paddingVertical: 6,
                          borderRadius: 8,
                          backgroundColor: selected
                            ? pressed
                              ? c.actionPressed
                              : c.action
                            : pressed
                              ? c.pressed
                              : c.inset,
                        },
                      ]}
                    >
                      <Text
                        numberOfLines={1}
                        style={[styles.meta, { flexShrink: 1, color: selected ? c.onAccent : c.text }]}
                      >
                        {o.label}
                      </Text>
                      <Text style={[styles.meta, { color: c.onAccent, opacity: selected ? 1 : 0 }]}>×</Text>
                    </View>
                  )}
                </Pressable>
              );
            })}
          </ScrollView>
          <View style={{ width: 44 }}>
            {!!count && <IconButton icon="x-mark" label="Clear filters" onPress={() => feed.apply(defaults)} />}
          </View>
        </View>
      )}
      {open && <FiltersSheet kind={kind} feed={feed} initial={f} close={() => setOpen(false)} />}
    </View>
  );
}
