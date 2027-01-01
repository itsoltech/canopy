import { loadScheduledTasks } from "#lib/features/schedules/load.ts";
import type { PageLoad } from "./$types";

export const load = loadScheduledTasks satisfies PageLoad;
