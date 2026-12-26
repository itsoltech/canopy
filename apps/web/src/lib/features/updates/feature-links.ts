import type { ModuleId } from "@canopy/domain";
import type { NoteEntry } from "@canopy/domain/release/notes";
import { featureDestination } from "@canopy/client-state/discovery/feature-links";
import { settingsSectionEnabled } from "@canopy/ui/settings";
import type { GatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
import { findTask, taskHref } from "#lib/features/explore/catalog.ts";
import { sectionOf } from "#lib/features/navigation/sections.svelte.ts";
import { views } from "#lib/features/navigation/views.ts";

const homes = new Map<string, string>(Object.values(views).map(({ id, home }) => [id, home]));

/** Release text and URLs never become actions. Unmapped changes keep just their original PR link. */
export function featureLink(
  entry: NoteEntry,
  modules: readonly ModuleId[],
  capabilities: GatewayCapabilities | undefined,
  tipsEnabled: boolean,
) {
  const target = featureDestination(entry, homes);

  if (!target) return;

  if (target.example) {
    if (!tipsEnabled) return;
    const task = findTask(target.example);

    return task && { href: taskHref(task.id), label: "Try example", title: task.title };
  }

  const { href } = target;

  if (!href) return;
  const [path = href] = href.split("#");
  const module = sectionOf(path);

  if (module && !modules.includes(module)) return;

  if (!settingsSectionEnabled(path, modules) || capabilities?.confirms(path) === false) return;

  return { href, label: "Try it", title: entry.summary };
}
