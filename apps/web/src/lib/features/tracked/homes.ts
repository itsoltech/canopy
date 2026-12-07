import { str, type JsonObject } from "#lib/shared/json.ts";
import type { HomeState, TrackedHome } from "./tracked-feed.svelte.ts";

const homeStates: readonly HomeState[] = ["ready", "offline", "unsupported", "unavailable"];

/** A home of a tracked list page as the BFF sends it; none for a state this client does not know. */
export function trackedHome(value: JsonObject): TrackedHome[] {
  const state = homeStates.find((candidate) => candidate === value["state"]);
  const detail = str(value["detail"]);

  return state ? [{ homeId: str(value["homeId"]), label: str(value["label"]), state, ...(detail && { detail }) }] : [];
}
