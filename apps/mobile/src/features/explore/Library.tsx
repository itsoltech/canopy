import { useState } from "react";
import { router } from "expo-router";
import { Text, View } from "react-native";
import { searchTasks, tasks, taskGroups, type ExploreTask } from "@canopy/client-state/discovery/catalog";
import { asksForMessageCheck } from "@canopy/client-state/discovery/message-check";
import { useAppearance } from "../../state/appearance";
import { useDevicePreferences } from "../settings/device-preferences";
import { SavedTemplates } from "../threads/SavedTemplates";
import { Button, Segmented } from "../../ui/components";
import { SearchField } from "../../ui/SearchField";
import { styles, useColors } from "../../ui/theme";
import { useAvailability } from "./availability";
import { useDiscovery } from "./actions";
import { ChoiceRow, Examples, examplesById } from "./Examples";

const filters = [
  { value: "all", label: "All" },
  { value: "ready", label: "Ready to use" },
  { value: "you", label: "For you" },
] as const;

export function Library({ projectId }: { projectId?: string }) {
  const { threadsEnabled } = useAppearance();
  const { view } = useDevicePreferences();
  const c = useColors();
  const availability = useAvailability();
  const actions = useDiscovery();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<(typeof filters)[number]["value"]>("all");
  const search = query.trim();
  const plan = threadsEnabled && asksForMessageCheck(search);
  const favorites = examplesById(view.favoriteExamples);
  const recent = examplesById(view.recentExamples).filter((task) => !favorites.includes(task));

  const ready = threadsEnabled ? tasks.filter((task) => !task.destination && availability.ready(task, projectId)) : [];

  const forYou = Array.from(
    new Set([
      ...favorites,
      ...recent,
      ...ready.filter(
        (item) => !item.destination && (item.tool || item.connector || item.project || item.id === "email"),
      ),
    ]),
  );

  const select = (task: ExploreTask) => actions.explore(task.id, projectId);
  const source = filter === "all" ? tasks : filter === "ready" ? ready : forYou;
  const matches = search ? searchTasks(search) : [];
  const rows = search ? matches.filter((task) => source.includes(task)) : source;
  const grouped = !search && filter === "all";
  const saved = grouped ? [...favorites, ...recent] : [];

  function submit(text: string) {
    // The keyboard can submit before React renders the final change.
    const request = text.trim();

    if (!request) return;

    if (threadsEnabled && asksForMessageCheck(request)) return actions.plan(request, projectId);

    const results = request === search ? matches : searchTasks(request);
    const first = results.find((task) => source.includes(task));

    if (first) select(first);
    else if (results.length) setFilter("all");
    else actions.ask(request, projectId);
  }

  return (
    <>
      <SearchField value={query} onChange={setQuery} onSubmit={submit} label="Find a task or ask a question" />
      <View>
        <ChoiceRow
          icon="question-mark-circle"
          title="Ask about Canopy"
          detail={search ? undefined : "Find a feature or get help with setup."}
          onPress={() => actions.ask(search, projectId)}
        />
        {plan && (
          <ChoiceRow icon="clock" title="Plan a message check" onPress={() => actions.plan(search, projectId)} />
        )}
      </View>
      {threadsEnabled && <Segmented wrap value={filter} onChange={setFilter} options={[...filters]} />}
      {grouped && (
        <>
          {threadsEnabled && <SavedTemplates />}
          <Examples items={favorites} select={select} title="Favorites" />
          <Examples items={recent} select={select} title="Recently opened" />
        </>
      )}
      {grouped ? (
        taskGroups.map((group) => (
          <Examples
            key={group}
            title={group}
            items={rows.filter((item) => item.group === group && !saved.includes(item))}
            select={select}
          />
        ))
      ) : (
        <Examples items={rows} select={select} />
      )}
      {!rows.length &&
        !plan &&
        (matches.length ? (
          <Button title="Show all matches" onPress={() => setFilter("all")} />
        ) : (
          <View style={{ gap: 10 }}>
            <Text style={[styles.body, { color: c.muted }]}>
              {search
                ? "No matching examples. Try a shorter search."
                : availability.checked
                  ? "Set up an agent or save a favorite to get started."
                  : "Checking available agents…"}
            </Text>
            {search ? (
              <Button
                title="Clear search"
                onPress={() => {
                  setFilter("all");
                  setQuery("");
                }}
              />
            ) : (
              <Button title="Set up Canopy" onPress={() => router.push("/setup")} />
            )}
          </View>
        ))}
      {grouped && <Button title="Set up Canopy" onPress={() => router.push("/setup")} />}
    </>
  );
}
