import { workspaceActions } from "#lib/features/projects/server/workspace-actions.ts";
import type { Actions } from "./$types";

/** Project pages moved to Projects; workspace forms opened here before keep posting to the same actions. */
export const actions: Actions = workspaceActions;
