<script lang="ts" module>
  import type { IconName } from "#lib/shared/ui/icons.ts";
  import type { Tone } from "#lib/shared/ui/tone.ts";
  import type { ProjectPullRequest, PullRequestInvolvement } from "./api.ts";

  /** Something about a pull request that needs its owner, in words. */
  export interface RowCue {
    label: string;
    tone: Tone;
    icon?: IconName;
  }

  /**
   * What a row says on its attention line, in this order: a review the owner was asked for, an assignment, changes
   * requested, and a row that opens on GitHub. A relation the Involvement filter already states is left out.
   */
  export function attentionCues(row: ProjectPullRequest, involvement: PullRequestInvolvement): RowCue[] {
    const cues: RowCue[] = [];

    if (row.viewerRelations.includes("review_requested") && involvement !== "review_requested") {
      cues.push({ label: "Review requested from you", tone: "amber" });
    }

    if (row.viewerRelations.includes("assigned") && involvement !== "assigned") {
      cues.push({ label: "Assigned to you", tone: "sky" });
    }

    if (row.reviewDecision === "changes_requested") cues.push({ label: "Changes requested", tone: "rose" });

    if (row.accessKind === "mcp") {
      cues.push({ label: "Opens on GitHub", tone: "neutral", icon: "arrow-top-right-on-square" });
    }

    return cues;
  }
</script>

<script lang="ts">
  import Badge from "#lib/shared/ui/Badge.svelte";

  /** The attention line of a pull request row: one compact badge per cue, on as many lines as they need. */
  let { cues }: { cues: readonly RowCue[] } = $props();
</script>

<span class="flex min-w-0 flex-wrap items-center gap-1 pt-1">
  {#each cues as cue (cue.label)}
    {#if cue.icon}<Badge compact tone={cue.tone} icon={cue.icon}>{cue.label}</Badge>{:else}<Badge
        compact
        tone={cue.tone}>{cue.label}</Badge
      >{/if}
  {/each}
</span>
