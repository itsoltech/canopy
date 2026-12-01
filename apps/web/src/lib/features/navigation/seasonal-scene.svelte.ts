import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
import { seasonalAccentFor } from "./seasonal-accents.ts";

class SeasonalScene {
  // Keep server output independent of when the server module was first loaded.
  private now = $state<Date | null>(null);

  get snow() {
    return (
      this.now !== null && devicePreferences.values.seasonalAccents === "on" && seasonalAccentFor(this.now) === "snow"
    );
  }

  connect() {
    let timer: ReturnType<typeof setTimeout>;

    const refresh = () => {
      clearTimeout(timer);
      const now = new Date();
      this.now = now;
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timer = setTimeout(refresh, midnight.getTime() - now.getTime());
    };

    refresh();
    window.addEventListener("focus", refresh);

    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", refresh);
    };
  }
}

export const seasonalScene = new SeasonalScene();
