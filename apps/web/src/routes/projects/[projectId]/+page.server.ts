import { workspaceActions } from "#lib/features/projects/server/workspace-actions.ts";
import type { Actions } from "./$types";

/** A project's workspace actions, shared with the former Settings route. */
export const actions: Actions = workspaceActions;
