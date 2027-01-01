import { MentionKind, type Mention, type ui } from "@canopy/contracts";
import { fileLocation } from "@canopy/domain/file-references";
import { modelFormat, validExactThreadFilePath } from "@canopy/domain/thread-files";
import { SvelteMap } from "svelte/reactivity";
import { getContext, setContext } from "svelte";
import { observeFileLinks } from "#lib/shared/ui/markdown/file-links.ts";

/** One viewer per visible timeline. An unmounted message never resumes a transfer on scroll. */
const PREVIEWS = Symbol("message-models");

type Previews = { active: string; reveal: (element: HTMLElement) => void };

export const provideModelPreviews = (value: Previews) => setContext(PREVIEWS, value);
export const useModelPreviews = () => getContext<Previews | undefined>(PREVIEWS);

/** Collect mounted links instead of lexing message text twice. A repeated link has its own lifetime. */
export function messageModels() {
  const previews = useModelPreviews();
  const links = new SvelteMap<symbol, string>();

  observeFileLinks((link) => {
    const path = fileLocation(link).path;

    if (!modelFormat(path)) return;
    const id = Symbol();
    links.set(id, path);

    return () => links.delete(id);
  });

  function paths(mentions: readonly Mention[] = []) {
    if (!previews) return [];
    const paths = new Set(links.values());

    for (const mention of mentions) {
      if (mention.kind !== MentionKind.FILE || mention.isDir) continue;
      const path = `./${mention.name.replace(/^\.\//, "")}`;

      if (modelFormat(path) && validExactThreadFilePath(path)) paths.add(path);
    }

    return [...paths];
  }

  function attachments(files: readonly ui.Attachment[]) {
    return previews ? files.filter((file) => file.kind === "file" && modelFormat(file.name)) : [];
  }

  return { paths, attachments };
}
