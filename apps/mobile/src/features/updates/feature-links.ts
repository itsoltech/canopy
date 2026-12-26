import { router } from "expo-router";
import { findTask } from "@canopy/client-state/discovery/catalog";
import { featureDestination } from "@canopy/client-state/discovery/feature-links";
import type { NoteEntry } from "@canopy/domain/release/notes";
import { useAppearance } from "../../state/appearance";
import { useSession } from "../../state/session";
import { useDiscovery } from "../explore/actions";
import { useOpenSettingsSection } from "../settings/navigation";
import { useSettingsCatalog } from "../settings/section-catalog";

const homes = new Map([
  ["connectors", "/connectors"],
  ["projects", "/projects"],
  ["skills", "/skills"],
  ["issues", "/issues"],
  ["pull-requests", "/pull-requests"],
  ["bots", "/bots"],
  ["threads", "/threads/new"],
  ["automations", "/automations"],
  ["today", "/today"],
  ["explore", "/explore"],
]);

// Map only destinations available on the phone. No release field becomes a router path.
const sections = new Map<string, [section: string, topic?: string]>([
  ["/connectors", ["connectors"]],
  ["/connectors/github", ["github"]],
  ["/projects", ["projects"]],
  ["/skills", ["agent-environment", "skills"]],
  ["/skills#topic-computers", ["agent-environment", "computers"]],
  ["/settings/appearance#topic-interface", ["appearance", "interface"]],
  ["/settings/appearance#topic-navigation", ["appearance", "navigation"]],
  ["/settings/agent-tools#topic-access", ["agent-tools"]],
  ["/settings/app-updates#topic-status", ["app-updates"]],
  ["/settings/providers", ["providers"]],
  ["/settings/providers#topic-limits", ["providers", "limits"]],
  ["/settings/workers#topic-pools", ["workers"]],
  ["/settings/memory", ["memory", "notes"]],
]);

export type FeatureLink = { title: string; label: string; onPress: () => void };

export function useFeatureLinks(close: () => void, openIssues: () => void) {
  const { session } = useSession();
  const { threadsEnabled, botsEnabled, tipsEnabled } = useAppearance();
  const catalog = useSettingsCatalog();
  const settings = useOpenSettingsSection();
  const discovery = useDiscovery();

  function page(href: string) {
    if (href === "/issues") return openIssues;

    if (href === "/explore") return () => discovery.explore();

    if (href === "/automations" && threadsEnabled) return () => router.navigate("/automations");

    if (href === "/threads/new" && threadsEnabled) return () => router.push("/new-thread");

    if (href === "/today" && threadsEnabled) return discovery.today;

    const section = sections.get(href);

    if (!section) return;
    const [name, topic] = section;
    const path = `/settings/${name}`;

    if (catalog.waitingFor(path) || !catalog.available.some((item) => item.href === path)) return;

    return () => settings(name, topic ? { topic } : undefined);
  }

  return (entry: NoteEntry): FeatureLink | undefined => {
    if (!session) return;
    const target = featureDestination(entry, homes);

    if (!target) return;

    const id =
      target.example ??
      (target.href === "/pull-requests"
        ? "review-pr"
        : target.href === "/bots" && botsEnabled
          ? "personal-bot"
          : undefined);

    if (id && !tipsEnabled) return;
    const task = id && findTask(id);
    const go = task ? () => discovery.explore(task.id) : target.href && page(target.href);

    if (!go) return;

    const title = task ? "Try example" : "Try it";

    return {
      title,
      label: `${title} “${task ? task.title : entry.summary}”`,
      onPress() {
        close();
        go();
      },
    };
  };
}
