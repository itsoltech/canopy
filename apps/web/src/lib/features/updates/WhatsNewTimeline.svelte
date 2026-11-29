<script lang="ts">
  import type { VersionNotes } from "@canopy/domain/release/notes";
  import { appVersionIncreased } from "@canopy/domain/release/note-range";
  import WhatsNewRelease from "./WhatsNewRelease.svelte";

  /**
   * Recent releases of the running channel, newest first, on one rail. The installed release opens first;
   * the releases the last update brought (newer than `previous`) keep a stronger rail.
   */
  let { releases, current, previous }: { releases: readonly VersionNotes[]; current: string; previous: string } =
    $props();

  /** At or after the version the user updated from, up to the installed one. */
  function reached(version: string | undefined) {
    return Boolean(previous && version && (version === previous || appVersionIncreased(previous, version)));
  }
</script>

<ol role="list" aria-label="Recent releases" class="grid">
  {#each releases as release, i (release.version)}
    {@const installed = release.version === current}
    <WhatsNewRelease
      {release}
      {installed}
      open={i === 0}
      previous={Boolean(previous) && release.version === previous}
      inUpdate={!installed && release.version !== previous && reached(release.version)}
      first={i === 0}
      last={i === releases.length - 1}
      railAbove={reached(release.version)}
      railBelow={reached(releases[i + 1]?.version)}
    />
  {/each}
</ol>
