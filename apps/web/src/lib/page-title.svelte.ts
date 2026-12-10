import { createContext, onMount } from "svelte";
import type { ui } from "@canopy/contracts";
import { windowTitle } from "./application-name.ts";

type TitleParts = () => (string | undefined)[];

const [getPage, setPage] = createContext<{ title?: TitleParts }>();

/** Only the active page supplies the title under Settings. Each window has its own layout. */
export function providePageTitle() {
  const page = $state<{ title?: TitleParts }>({});
  setPage(page);

  return () => windowTitle(...(page.title?.() ?? []));
}

export function usePageTitle(parts: TitleParts) {
  const page = getPage();
  onMount(() => {
    page.title = parts;

    return () => {
      if (page.title === parts) delete page.title;
    };
  });
}

export function projectNameForTitle(project: ui.Project | undefined) {
  return project?.kind === "project" ? project.name : undefined;
}
