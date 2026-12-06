/**
 * What each view's sidebar search holds. It outlives the sidebar, so moving between views (and the drawer opening
 * or closing) keeps the filter the user typed, until the renderer reloads. The narrow Projects page shares its
 * sidebar's query.
 */
export const sidebarQueries = $state<Record<"threads" | "bots" | "projects", string>>({
  threads: "",
  bots: "",
  projects: "",
});
