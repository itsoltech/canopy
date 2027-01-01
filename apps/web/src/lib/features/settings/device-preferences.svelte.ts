import { playfulPreference } from "@canopy/client-state/playful";
import { toast } from "#lib/shared/ui/toast.svelte.ts";
import { codexVoices } from "@canopy/domain/codex-voices";
import { localFontFamily } from "@canopy/ui/fonts";
import {
  DeviceViewPreferences,
  deviceViewDefaults,
  deviceViewStorageKey,
  type DeviceViewValues,
} from "@canopy/client-state/device-view";

/** Values are strings at the storage boundary; only declared choices are accepted. */
export const deviceChoices = {
  codexVoice: ["default", ...codexVoices],
  attachmentMarkdown: ["rendered", "source"],
  threadNotifications: ["off", "notifications", "sound"],
  botNotifications: ["off", "notifications", "sound"],
  claudeLimitResetNotifications: ["off", "on"],
  codexLimitResetNotifications: ["off", "on"],
  inAppNotifications: ["on", "off"],
  showToday: ["off", "on"],
  showDecisions: ["off", "on"],
  showActivity: ["on", "off"],
  showConnectors: ["on", "off"],
  showIssues: ["on", "off"],
  showPullRequests: ["on", "off"],
  showProjects: ["on", "off"],
  showSkills: ["on", "off"],
  showAutomations: ["on", "off"],
  showAutoresearch: ["on", "off"],
  navigationLabels: ["auto", "icons", "labels"],
  showNavigationLabelToggle: ["on", "off"],
  activityNotch: ["off", "on"],
  showFinishedSubagents: ["off", "on"],
  subagentsExpanded: ["off", "on"],
  finishedSubagentsExpanded: ["off", "on"],
  workWhileWorking: ["expanded", "collapsed"],
  workAfterTurn: ["collapse", "keep-open"],
  workToolCalls: ["collapsed", "expanded"],
  timeFormat: ["system", "12h", "24h"],
  animations: ["on", "off"],
  animationSpeed: ["fast", "standard", "slow"],
  reduceMotion: ["system", "always"],
  focusIndicators: ["keyboard", "always", "off"],
  interfaceDensity: ["standard", "compact"],
  contrast: ["standard", "strong", "maximum"],
  effortDisplay: ["name", "bars"],
  contextDisplay: ["off", "circle", "text", "bar", "percentage"],
  providerLimitsLayout: ["grouped", "separate"],
  renderMath: ["on", "off"],
  linkIcons: ["on", "off"],
  seasonalAccents: ["on", "off"],
  playfulMode: playfulPreference.choices,
  interfaceFont: ["canopy", "system", "serif"],
  interfaceSize: ["12", "14", "16", "18"],
  monoFont: ["system", "menlo", "consolas"],
  monoSize: ["12", "13", "14", "16"],
  wrapCode: ["off", "on"],
  wrapDiffs: ["off", "on"],
  diffLayout: ["stacked", "split"],
  hideWhitespace: ["off", "on"],
  diffFileState: ["expanded", "collapsed"],
  diffColors: ["red-green", "blue-orange"],
  fileLinks: ["canopy", "app"],
} as const;

export type DeviceKey = keyof typeof deviceChoices;

export const deviceDefaults: Record<DeviceKey, string> = {
  codexVoice: "default",
  attachmentMarkdown: "rendered",
  threadNotifications: "off",
  botNotifications: "off",
  claudeLimitResetNotifications: "off",
  codexLimitResetNotifications: "off",
  inAppNotifications: "on",
  showToday: "off",
  showDecisions: "off",
  showActivity: "on",
  showConnectors: "on",
  showIssues: "on",
  showPullRequests: "on",
  showProjects: "on",
  showSkills: "on",
  showAutomations: "on",
  showAutoresearch: "on",
  navigationLabels: "auto",
  showNavigationLabelToggle: "on",
  activityNotch: "off",
  showFinishedSubagents: "off",
  subagentsExpanded: "off",
  finishedSubagentsExpanded: "off",
  workWhileWorking: "expanded",
  workAfterTurn: "collapse",
  workToolCalls: "collapsed",
  timeFormat: "system",
  animations: "on",
  animationSpeed: "standard",
  reduceMotion: "system",
  focusIndicators: "keyboard",
  interfaceDensity: "standard",
  contrast: "standard",
  effortDisplay: "name",
  contextDisplay: "off",
  providerLimitsLayout: "separate",
  renderMath: "on",
  linkIcons: "on",
  seasonalAccents: "on",
  playfulMode: playfulPreference.defaultValue,
  interfaceFont: "canopy",
  interfaceSize: "14",
  monoFont: "system",
  monoSize: "13",
  wrapCode: "off",
  wrapDiffs: "off",
  diffLayout: "stacked",
  hideWhitespace: "off",
  diffFileState: "expanded",
  diffColors: "red-green",
  fileLinks: "canopy",
};

const prefix = "canopy:preferences:";
const viewKey = prefix + "view";

export class DevicePreferences {
  values = $state<Record<DeviceKey, string>>({ ...deviceDefaults });
  view = $state<DeviceViewValues>({ ...deviceViewDefaults });
  viewScope = $state("");
  readonly viewLoaded = $derived(Boolean(this.viewScope));
  #viewKey = "";
  #view = this.#createView();

  #createView() {
    return new DeviceViewPreferences(
      (values) => (this.view = values),
      (raw) => {
        try {
          localStorage.setItem(this.#viewKey, raw);
        } catch {
          toast("The preference could not be saved. Allow browser storage to keep it after closing this tab.", {
            tone: "error",
          });
        }
      },
    );
  }

  connectView(scope: string): () => void {
    this.#viewKey = deviceViewStorageKey(scope);
    this.#view = this.#createView();

    try {
      this.#view.load(localStorage.getItem(this.#viewKey) ?? localStorage.getItem(viewKey));
    } catch {
      this.#view.load(null);
    }

    this.viewScope = scope;

    const read = (event: StorageEvent) => {
      if (event.key !== this.#viewKey && event.key !== null) return;

      try {
        this.#view.load(localStorage.getItem(this.#viewKey));
      } catch {
        // Keep this tab's state when storage becomes unavailable.
      }
    };

    window.addEventListener("storage", read);

    return () => {
      window.removeEventListener("storage", read);
      this.viewScope = "";
    };
  }

  initializeView(legacy: Partial<DeviceViewValues>): void {
    if (this.viewLoaded) this.#view.initialize(legacy);
  }

  setView(change: Partial<DeviceViewValues>): void {
    if (this.viewLoaded) this.#view.set(change);
  }

  dismissGoal(goalId: string): void {
    if (this.viewLoaded) this.#view.dismissGoal(goalId);
  }

  connect(): () => void {
    const read = () => {
      try {
        for (const key of Object.keys(deviceChoices)) {
          if (!isDeviceKey(key)) continue;
          const value = localStorage.getItem(prefix + key);
          this.values[key] = value && validChoice(key, value) ? value : deviceDefaults[key];
        }
      } catch {
        // Private browsing may deny storage. Defaults remain usable in memory.
      }
    };

    read();
    window.addEventListener("storage", read);

    return () => window.removeEventListener("storage", read);
  }

  set(key: DeviceKey, value: string): void {
    if (!validChoice(key, value)) return;
    this.values[key] = value;

    try {
      if (value === deviceDefaults[key]) localStorage.removeItem(prefix + key);
      else localStorage.setItem(prefix + key, value);
    } catch {
      toast("The preference could not be saved. Allow browser storage to keep it after closing this tab.", {
        tone: "error",
      });
    }
  }

  reset(keys: readonly DeviceKey[]): void {
    for (const key of keys) this.set(key, deviceDefaults[key]);
  }
}

function isDeviceKey(key: string): key is DeviceKey {
  return Object.hasOwn(deviceChoices, key);
}

function validChoice(key: DeviceKey, value: string): boolean {
  if ((key === "interfaceFont" || key === "monoFont") && localFontFamily(value)) return true;

  return deviceChoices[key].some((choice) => choice === value);
}

export const devicePreferences = new DevicePreferences();

export const limitResetDeviceKeys = {
  claude: "claudeLimitResetNotifications",
  codex: "codexLimitResetNotifications",
} as const;

export const notificationDeviceKeys = [
  "threadNotifications",
  "botNotifications",
  ...Object.values(limitResetDeviceKeys),
  "inAppNotifications",
] as const;

export const appearanceDeviceKeys = [
  "showDecisions",
  "showActivity",
  "showConnectors",
  "showIssues",
  "showPullRequests",
  "showProjects",
  "showSkills",
  "showAutomations",
  "showAutoresearch",
  "navigationLabels",
  "showNavigationLabelToggle",
  "animations",
  "animationSpeed",
  "reduceMotion",
  "interfaceDensity",
  "contrast",
  "effortDisplay",
  "contextDisplay",
  "renderMath",
  "linkIcons",
  "seasonalAccents",
  "playfulMode",
  "interfaceFont",
  "interfaceSize",
  "monoFont",
  "monoSize",
  "wrapCode",
  "wrapDiffs",
] as const;

export const diffDeviceKeys = ["diffLayout", "hideWhitespace", "diffFileState", "diffColors"] as const;
