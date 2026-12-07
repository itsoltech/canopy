import type { ModuleId } from "@canopy/domain";

/**
 * What each view's sidebar search holds. It outlives the sidebar, so moving between views (and the drawer opening
 * or closing) keeps the filter the user typed, until the renderer reloads.
 */
export const sidebarQueries = $state<Record<ModuleId, string>>({ threads: "", bots: "" });
