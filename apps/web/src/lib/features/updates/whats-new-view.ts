import { noteGroups } from "@canopy/domain/release/note-range";
import type { NoteEntry, VersionNotes } from "@canopy/domain/release/notes";
import type { AppChannel } from "@canopy/domain/release/identity";
import { releaseChannel } from "@canopy/domain/release/version";
import type { IconName } from "#lib/shared/ui/icons.ts";
import type { Tone } from "#lib/shared/ui/tone.ts";

export type NoteType = NoteEntry["type"];

/** Kind of change: the icon and hue repeat the group title, they never replace it. */
export const noteLooks: Record<NoteType, { icon: IconName; tone: Tone }> = {
  feat: { icon: "plus", tone: "sky" },
  perf: { icon: "arrow-up", tone: "violet" },
  fix: { icon: "check", tone: "emerald" },
};

interface ChannelLook {
  tone: Tone;
  card: string;
  track: string;
  step: string;
  installed: string;
}

const silver: ChannelLook = {
  tone: "neutral",
  card: "from-zinc-950/2 to-zinc-950/5 ring-divider dark:from-white/2 dark:to-white/6",
  track: "from-zinc-950/10 to-zinc-950/70 dark:from-white/10 dark:to-white/70",
  step: "bg-zinc-500 dark:bg-zinc-400",
  installed: "bg-zinc-950 ring-zinc-950/10 dark:bg-white dark:ring-white/15",
};

/** The update header takes the hue of the channel's app icon: Nightly violet, Beta amber, Stable silver. */
export const channelLooks: Record<AppChannel, ChannelLook> = {
  nightly: {
    tone: "violet",
    card: "from-violet-500/3 to-violet-500/10 ring-violet-500/20 dark:from-violet-400/4 dark:to-violet-400/16 dark:ring-violet-400/25",
    track: "from-violet-500/15 to-violet-600 dark:from-violet-400/15 dark:to-violet-300",
    step: "bg-violet-500/70 dark:bg-violet-300/70",
    installed: "bg-violet-600 ring-violet-500/20 dark:bg-violet-300 dark:ring-violet-300/20",
  },
  beta: {
    tone: "amber",
    card: "from-amber-500/3 to-amber-500/10 ring-amber-500/25 dark:from-amber-400/2 dark:to-amber-400/9 dark:ring-amber-400/15",
    track: "from-amber-500/15 to-amber-500 dark:from-amber-400/15 dark:to-amber-300",
    step: "bg-amber-500/80 dark:bg-amber-300/70",
    installed: "bg-amber-400 ring-amber-500/25 dark:bg-amber-300 dark:ring-amber-300/20",
  },
  stable: silver,
  development: silver,
};

export interface AreaGroup {
  area: string;
  entries: NoteEntry[];
}

/** One type's entries by area, in the order each area first appears (entries arrive newest first). */
export function areaGroups(entries: readonly NoteEntry[]): AreaGroup[] {
  const groups = new Map<string, NoteEntry[]>();

  for (const entry of entries) {
    const area = entry.scope.trim();
    const group = groups.get(area);

    if (group) group.push(entry);
    else groups.set(area, [entry]);
  }

  const named = [...groups].filter(([area]) => area);
  const other = groups.get("");

  return [...named, ...(other ? [["", other] as const] : [])].map(([area, list]) => ({ area, entries: list }));
}

export function typeCounts(entries: readonly NoteEntry[]) {
  return noteGroups
    .map((group) => ({ ...group, count: entries.filter((entry) => entry.type === group.type).length }))
    .filter((group) => group.count > 0);
}

/** “3 new · 1 fixed” for a release summary row. */
export function countSummary(entries: readonly NoteEntry[]): string {
  return typeCounts(entries)
    .map((group) => `${group.count} ${group.title.toLowerCase()}`)
    .join(" · ");
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** Publication dates of a set of releases as one localized range (“Nov 26 – 28, 2026”). */
export function releaseDates(releases: readonly VersionNotes[]): string {
  const times = releases.flatMap((release) => {
    const time = Date.parse(release.date);

    return Number.isFinite(time) ? [time] : [];
  });

  if (!times.length) return "";
  const format = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
  const first = Math.min(...times);
  const last = Math.max(...times);

  return first === last ? format.format(first) : format.formatRange(first, last);
}

export function releaseDate(release: VersionNotes): string {
  return new Date(release.date).toLocaleDateString(undefined, { dateStyle: "medium" });
}

export function channelName(version: string): string {
  const channel = releaseChannel(version);

  return channel === "development" ? "Development" : channel.charAt(0).toUpperCase() + channel.slice(1);
}
