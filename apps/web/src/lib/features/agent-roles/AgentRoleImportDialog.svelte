<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { HttpError } from "#lib/shared/http.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import { importAgentRole, type RoleScope } from "./api.ts";
  import { PROJECT_AGENT_ROLE_SLUG } from "@canopy/domain/project-agent-role-slug";
  import { roleName } from "./roles.ts";

  /**
   * Copies Markdown agent definitions into the project's roles (docs/ui-api.md, "Role agentów"): a plugin's
   * `agents/*.md` files or a folder of them. The worker reads each file's front matter and writes
   * `.agents/agents/<name>.md`; each file succeeds or fails on its own.
   */
  let { scope, onimported }: { scope: RoleScope; onimported: (role: ui.ProjectAgentRole) => void } = $props();

  type Row = {
    readonly path: string;
    status: "pending" | "done" | "failed" | "skipped";
    detail: string;
  };

  /** Plugin definitions are plain Markdown files of a few kilobytes. */
  const MAX_BYTES = 256 * 1024;

  let open = $state(false);
  let busy = $state(false);
  let rows = $state<Row[]>([]);
  let files = $state<HTMLInputElement>();
  let folder = $state<HTMLInputElement>();
  let pasted = $state("");

  export function show() {
    rows = [];
    pasted = "";
    open = true;
  }

  /** Imports one definition into `row`; a role the worker keeps but cannot start says why. */
  async function importOne(row: Row, markdown: string, slug: string) {
    try {
      const role = await importAgentRole(scope, markdown, slug);

      Object.assign(
        row,
        role.launchError
          ? { status: "failed", detail: `Added as ${roleName(role)}, but it cannot start: ${role.launchError}` }
          : { status: "done", detail: `Added as ${roleName(role)}` },
      );
      onimported(role);
    } catch (cause) {
      Object.assign(row, {
        status: "failed",
        detail: cause instanceof HttpError && cause.status < 500 ? cause.message : "Could not import this definition.",
      });
    }
  }

  async function importPasted() {
    const markdown = pasted.trim();

    if (!markdown || busy) return;
    rows = [{ path: "", status: "pending", detail: "Importing the pasted definition…" }];
    busy = true;
    await importOne(rows[0]!, markdown, "");
    busy = false;

    if (rows[0]?.status === "done") pasted = "";
  }

  /** `agents/svelte-review.md` → svelte-review; `agents/svelte-review/agent.md` → svelte-review. */
  function slugOf(path: string): string {
    const parts = path.split("/").filter(Boolean);
    const file = parts.at(-1) ?? "";
    const stem = file === "agent.md" ? (parts.at(-2) ?? "") : file.replace(/\.md$/i, "");

    return PROJECT_AGENT_ROLE_SLUG.test(stem) ? stem : "";
  }

  const isDefinition = (path: string) => /\.md$/i.test(path) && !/(^|\/)(README|CHANGELOG|LICENSE)[^/]*$/i.test(path);

  async function importFiles(list: FileList | null) {
    const picked = [...(list ?? [])].map((file) => ({ file, path: file.webkitRelativePath || file.name }));
    const definitions = picked.filter(({ path }) => isDefinition(path));

    if (!definitions.length) {
      rows = [
        {
          path: "",
          status: "skipped",
          detail: "The selection has no Markdown definitions. Choose .md files or a directory with them.",
        },
      ];

      return;
    }

    rows = definitions.map(({ path }) => ({ path, status: "pending", detail: "" }));
    busy = true;

    for (const [index, { file }] of definitions.entries()) {
      const row = rows[index]!;

      if (file.size > MAX_BYTES) {
        Object.assign(row, { status: "skipped", detail: "Skipped because it is larger than 256 KB." });
        continue;
      }

      await importOne(row, await file.text(), slugOf(row.path));
    }

    busy = false;
  }

  const done = $derived(rows.filter((row) => row.status === "done").length);
</script>

<Dialog
  bind:open
  dismissible={!busy}
  title="Import roles"
  description="Choose agent definitions in Markdown, for example a plugin’s agents directory. Each file becomes a role in .agents/agents."
>
  <div
    class="grid gap-4"
    role="group"
    aria-label="Definitions to import"
    ondragover={(event) => {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
    }}
    ondrop={(event) => {
      if (!event.dataTransfer?.files.length || busy) return;
      event.preventDefault();
      void importFiles(event.dataTransfer.files);
    }}
  >
    <div class="flex flex-wrap gap-2">
      <Button icon="document-text" disabled={busy} onclick={() => files?.click()}>Choose files</Button>
      <Button icon="folder-open" disabled={busy} onclick={() => folder?.click()}>Choose directory</Button>
    </div>
    <Field label="Or paste a definition" description="Front matter with name and description, then the instructions.">
      <Textarea name="agent-role-markdown" bind:value={pasted} rows={5} class="font-mono" disabled={busy} />
    </Field>
    <div>
      <Button disabled={busy || !pasted.trim()} onclick={() => void importPasted()}>Import pasted definition</Button>
    </div>
    {#if rows.length > 0}
      <ul class="grid gap-2" aria-live="polite">
        {#each rows as row, index (index)}
          <li class="flex min-w-0 items-start gap-2 text-base/6 sm:text-sm/6">
            <span class="flex h-lh shrink-0 items-center">
              {#if row.status === "pending"}<Spinner />{:else if row.status === "done"}<Icon
                  name="check-circle"
                  class="text-emerald-600 dark:text-emerald-400"
                />{:else}<Icon name="exclamation-circle" class="text-amber-600 dark:text-amber-400" />{/if}
            </span>
            <span class="grid min-w-0 flex-1">
              {#if row.path}<span class="truncate font-mono text-zinc-900 dark:text-zinc-100">{row.path}</span>{/if}
              {#if row.detail}<span class="text-sm/5 text-zinc-500 sm:text-xs/5 dark:text-zinc-400">{row.detail}</span
                >{/if}
            </span>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
  {#snippet footer()}
    <DialogActions>
      <Button variant={done ? "primary" : "secondary"} disabled={busy} onclick={() => (open = false)}>
        {done ? "Done" : "Close"}
      </Button>
    </DialogActions>
  {/snippet}
</Dialog>
<input
  bind:this={files}
  type="file"
  accept=".md,text/markdown"
  multiple
  class="sr-only"
  tabindex="-1"
  aria-hidden="true"
  onchange={(event) => {
    void importFiles(event.currentTarget.files);
    event.currentTarget.value = "";
  }}
/>
<input
  bind:this={folder}
  type="file"
  webkitdirectory
  class="sr-only"
  tabindex="-1"
  aria-hidden="true"
  onchange={(event) => {
    void importFiles(event.currentTarget.files);
    event.currentTarget.value = "";
  }}
/>
