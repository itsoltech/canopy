<script lang="ts">
  import type { VersionNotes } from "@canopy/domain/release/notes";
  import Badge from "#lib/shared/ui/Badge.svelte";
  import { releaseChannel } from "@canopy/domain/release/version";
  import { channelLooks, channelName, plural, releaseDate, releaseDates } from "./whats-new-view.ts";

  /**
   * The update at a glance: the version it came from, every release it brought, and the installed one.
   * Each step of the track is a release in the range; long runs keep both ends and fold the middle.
   */
  let {
    from,
    to,
    releases,
  }: {
    from: string;
    to: string;
    /** Newest first, as the range lists them. */
    releases: readonly VersionNotes[];
  } = $props();

  type Step = { kind: "from" | "between" | "to"; title: string } | { kind: "gap"; count: number };

  const ordered = $derived([...releases].reverse());

  const steps = $derived.by((): Step[] => {
    const between = ordered.filter((release) => release.version !== to);
    const head = between.length > 10 ? between.slice(0, 4) : between;
    const tail = between.length > 10 ? between.slice(-4) : [];

    const step = (release: VersionNotes): Step => ({
      kind: "between",
      title: `${release.version} · ${releaseDate(release)}`,
    });

    const installed = ordered.find((release) => release.version === to);

    return [
      { kind: "from", title: from },
      ...head.map(step),
      ...(tail.length ? [{ kind: "gap", count: between.length - 8 } as const, ...tail.map(step)] : []),
      { kind: "to", title: installed ? `${to} · ${releaseDate(installed)}` : to },
    ];
  });

  const dates = $derived(releaseDates(releases));
  const look = $derived(channelLooks[releaseChannel(to)]);
</script>

<section aria-label="Update" class={["rounded-xl bg-linear-to-r p-4 ring-1 sm:p-5", look.card]}>
  <p class="sr-only">
    Updated from {from} to {to}{releases.length ? ` in ${plural(releases.length, "release")}` : ""}.
  </p>
  <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm/5 text-muted sm:text-xs/5">
    <Badge compact tone={look.tone}>{channelName(to)}</Badge>
    {#if releases.length}<span class="tabular-nums">{plural(releases.length, "release")}</span>{/if}
    {#if dates}<span aria-hidden="true">·</span><span class="tabular-nums">{dates}</span>{/if}
  </div>
  <div aria-hidden="true" class="relative mt-4 flex h-5 items-center justify-between">
    <span class={["absolute inset-x-1.5 top-1/2 -mt-px h-0.5 rounded-full bg-linear-to-r", look.track]}></span>
    {#each steps as step, i (i)}
      {#if step.kind === "gap"}
        <span class="relative rounded-full bg-surface px-1.5 text-xs/5 text-muted tabular-nums">+{step.count}</span>
      {:else}
        <span
          title={step.title}
          class={[
            "relative rounded-full",
            step.kind === "from" && "size-2.5 bg-zinc-50 ring-2 ring-zinc-400 dark:bg-zinc-900 dark:ring-zinc-500",
            step.kind === "between" && ["size-2", look.step],
            step.kind === "to" && ["size-3.5 ring-4", look.installed],
          ]}
        ></span>
      {/if}
    {/each}
  </div>
  <div aria-hidden="true" class="mt-2 grid grid-cols-[minmax(0,1fr)_auto] items-end gap-4">
    <div class="min-w-0">
      <p class="break-anywhere text-base/6 text-muted sm:text-sm/6">{from}</p>
      <p class="text-sm/5 text-muted sm:text-xs/5">Previous</p>
    </div>
    <div class="min-w-0 text-right">
      <p class="break-anywhere text-xl/7 font-semibold tracking-tight sm:text-2xl/8">{to}</p>
      <p class="text-sm/5 text-muted sm:text-xs/5">Installed</p>
    </div>
  </div>
</section>
