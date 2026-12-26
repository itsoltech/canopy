import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
import { PlayfulMode } from "@canopy/client-state/playful";

export const playful = new PlayfulMode(
  () => devicePreferences.values.playfulMode,
  () => localStorage,
);
