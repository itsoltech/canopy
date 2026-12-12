<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { fixControls, type FixReview, type FixView } from "@canopy/client-state/github-fixes";
  import { safeHref } from "@canopy/domain/markdown";
  import { languageOfPath } from "#lib/shared/ui/code/languages.ts";
  import Diff from "#lib/features/threads/components/Diff.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import Field from "#lib/shared/ui/Field.svelte";

  let { review, view, class: className }: { review: FixReview; view: FixView; class?: ClassValue } = $props();
  const fields = $derived(fixControls(review, view));
  const disabled = $derived(view.busy || view.saving);
  const discussion = $derived(safeHref(review.thread.comments[0]?.url ?? ""));
</script>

<div class={["@container/fix grid min-w-0 gap-3", className]}>
  {#if view.summary}
    {#if fields.notice}
      <p class="text-amber-700 dark:text-amber-400">
        {fields.notice}
      </p>
    {/if}
    {#if view.partial}<p class="text-muted">GitHub may have more commits. Check the full PR on GitHub.</p>{/if}
    {#if fields.other}
      <div>
        <Button
          size="sm"
          variant="ghost"
          {disabled}
          onclick={() => fields.other && review.chooseCommit(fields.other.sha)}
          >Review proposal {fields.other.sha.slice(0, 7)}</Button
        >
      </div>
    {/if}
    {#if view.commits.length}
      <Field label="Commit" class="min-w-0">
        <Select
          name="Commit"
          placeholder="Choose…"
          value={view.commit?.sha}
          options={fields.commits}
          {disabled}
          onchange={(sha) => void review.chooseCommit(sha)}
        />
      </Field>
    {:else}<p>No commits available</p>{/if}
    {#if view.files.length}
      <div class="grid min-w-0 gap-2 @min-[28rem]/fix:grid-cols-[minmax(0,1fr)_auto]">
        <Field label="File" class="min-w-0">
          <Select
            name="File"
            placeholder="Choose…"
            value={view.file?.path}
            options={fields.files}
            {disabled}
            onchange={(path) => void review.chooseFile(path)}
          />
        </Field>
        {#if view.hunks.length > 1}
          <Field label="Diff hunk" class="min-w-0">
            <Select
              name="Diff hunk"
              placeholder="Choose lines"
              value={view.hunk?.key}
              options={fields.hunks}
              {disabled}
              onchange={(key) => review.chooseHunk(key)}
            />
          </Field>
        {/if}
      </div>
    {/if}
    {#if view.cursor && view.commit}
      <div>
        <Button
          size="sm"
          variant="ghost"
          {disabled}
          onclick={() => view.commit && review.chooseCommit(view.commit.sha, true)}>Load more files</Button
        >
      </div>
    {/if}
    {#if view.detail}<p role="status" class="text-muted">{view.detail}</p>{/if}
    {#if view.file && view.hunk}
      <div class="grid min-w-0 gap-2">
        <div class="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <span class="text-muted">Changes from the first parent</span>
          <a class="font-medium hover:underline" target="_blank" rel="noreferrer" href={safeHref(fields.diff)}
            >Open diff on GitHub</a
          >
        </div>
        {#key view.hunk.key}
          <Diff
            toolbar={false}
            bounded={false}
            lang={languageOfPath(view.file.path)}
            diff={view.hunk.patch}
            label={`${view.file.path}, ${view.hunk.label}`}
            class="max-h-64 min-w-0"
          />
        {/key}
      </div>
    {:else if view.file && !view.busy && safeHref(view.file.url)}
      <a class="justify-self-start hover:underline" target="_blank" rel="noreferrer" href={safeHref(view.file.url)}
        >Open file on GitHub</a
      >
    {/if}
    {#if view.hunk || fields.remove}
      <p class="text-muted">Your decision stays on this device. It doesn’t change the GitHub discussion.</p>
      <div class="flex flex-wrap items-center gap-2">
        {#if view.hunk && fields.confirm}
          <Button size="sm" {disabled} onclick={() => review.save("confirmed")}>Confirm fix</Button>
        {/if}
        {#if view.hunk && fields.change}
          <Button size="sm" variant="ghost" {disabled} onclick={() => review.save("linked")}>{fields.change}</Button>
        {/if}
        {#if fields.remove}
          <Button size="sm" variant="ghost" {disabled} onclick={() => review.save("dismissed")}>{fields.remove}</Button>
        {/if}
        {#if discussion}<a class="ml-auto hover:underline" target="_blank" rel="noreferrer" href={discussion}
            >Open discussion</a
          >{/if}
      </div>
    {/if}
  {/if}
  {#if view.busy}<p role="status" class="text-muted">Loading changes…</p>{/if}
  {#if view.error}
    <div class="flex flex-wrap items-center gap-2">
      <p role="alert">{view.error}</p>
      <Button size="sm" variant="ghost" onclick={() => review.start()}>Reload fix</Button>
    </div>
  {/if}
</div>
