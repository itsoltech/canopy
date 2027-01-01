import { sameItems } from "@canopy/domain/same-items";
import { getContext, setContext } from "svelte";
import { rendererDestinations, settingsSectionMethods } from "@canopy/ui/settings";
import { isJsonObject, isString } from "#lib/shared/json.ts";
import {
  migrationEvent,
  readServerMigration,
  type ServerSqliteMigration,
} from "#lib/shared/server-sqlite-migration.ts";
import { requestJson } from "#lib/shared/http.ts";
import { clearHistory } from "./history.ts";
import { threadCache } from "../threads/thread-cache.ts";
import { botCache } from "../bots/cache.ts";
import { queries } from "#lib/shared/queries.svelte.ts";
import { resetTrackedFeeds, setTrackedScope } from "../tracked/tracked-feed.svelte.ts";
import { newThreadSeed } from "../threads/new-thread-seed.ts";

const sections = {
  "/bots/rooms": ["GetBotRoom", "PostBotRoomMessage"],
  "/usage": ["GetUsageStats"],
  "/bots": ["ListBots", "GetBot", "SendBotMessage"],
  "/pull-requests": ["GetPullRequest", "LinkThreadPullRequest"],
  ...settingsSectionMethods,
  ...Object.fromEntries(rendererDestinations.map(({ href, methods }) => [href, methods])),
};

/**
 * Methods a page checks on its own path after negotiation. The page can keep navigation available when the gateway
 * lacks a feature. Detail pages (`/pull-requests/[id]`) keep the requirements of `sections`.
 */
const exactSections = new Map<string, readonly string[]>([
  ["/pull-requests", ["ListProjectPullRequests", "ResolveProjectPullRequest"]],
  ["/issues", ["ListIssues"]],
  ["/autoresearch", ["Autoresearch"]],
  [
    "/automations",
    [
      ...settingsSectionMethods["/settings/schedules"],
      "ListAutomations",
      "SaveAutomation",
      "DeleteAutomation",
      "RunAutomation",
    ],
  ],
]);

/** Methods a page needs: its own path's, else those of the longest path above it (`/connectors/github` over `/connectors`). */
function requiredMethods(path: string): readonly string[] {
  let found: { prefix: string; methods: readonly string[] } | undefined;

  for (const [prefix, methods] of Object.entries(sections)) {
    if (path !== prefix && !path.startsWith(`${prefix}/`)) continue;

    if (!found || prefix.length > found.prefix.length) found = { prefix, methods };
  }

  return found?.methods ?? [];
}

/** Capabilities read again while visible, besides connection changes (ms). */
const RESUME_MS = 60_000;
const FALLBACK_MS = 5 * RESUME_MS;

export class GatewayCapabilities {
  state = $state("checking");
  verified = $state(false);
  migration = $state.raw<ServerSqliteMigration>();
  #lastReady = 0;
  #generation = 0;
  #scopeGeneration = 0;
  #pending?: Promise<boolean>;
  message = $state("");
  methods = $state.raw<readonly string[]>();
  /** A negotiation answered; `methods` stays unset afterwards only for a gateway that lists none. */
  negotiated = $state(false);
  gatewayRole = $state("");
  linkedComputers = $state(false);
  offerOnboarding = $state<boolean>();
  archiveWorkerFilter = $state(false);
  botMascotReferenceImage = $state(false);
  independentBotGroups = $state(false);
  /** Set by the BFF only in this desktop's local mode, independent of the gateway's role. */
  localDesktop = $state(false);
  remoteDesktop = $state(false);
  pushRelaySettings = $state(false);
  clientPreferencesScope = $state("");
  /** This web app is "older" or "newer" than the gateway; "" when they match or it doesn't apply. */
  webLag = $state("");
  /** The gateway runs inside this desktop app (local mode): only the desktop role offers linked computers. */
  get ownGateway() {
    return this.linkedComputers;
  }
  get incompatible() {
    return ["gateway-update", "app-update", "pairing"].includes(this.state);
  }
  supports(path: string) {
    if (path === "/settings/computers" || path.startsWith("/settings/computers/")) {
      if (this.remoteDesktop) return true; // The page offers local guidance without gateway methods.

      if (!this.linkedComputers) return false;
    }

    return !this.methods || requiredMethods(path).every((method) => this.methods?.includes(method));
  }
  /**
   * Whether the gateway confirmed the methods of a path with its own requirements (`exactSections`): undefined until
   * the first negotiation, false for a gateway that lists no methods. Other paths answer as `supports`.
   */
  confirms(path: string): boolean | undefined {
    const methods = exactSections.get(path);

    if (!methods) return this.supports(path);

    if (!this.negotiated) return undefined;

    return !!this.methods && methods.every((method) => this.methods?.includes(method));
  }
  /** A single gateway method, for a part of a page; unknown until the first negotiation, then assumed. */
  supportsMethod(method: string) {
    return !this.methods || this.methods.includes(method);
  }
  unavailableMessage(path: string) {
    return path.startsWith("/settings/computers") && !this.linkedComputers
      ? "Linked computers are available only in the Canopy desktop app"
      : "Update Canopy on your gateway to use this feature";
  }
  reload(fresh = false) {
    if (!fresh && this.#pending) return this.#pending;
    const generation = ++this.#generation;

    return (this.#pending = this.#read(generation).finally(() => {
      if (generation === this.#generation) this.#pending = undefined;
    }));
  }

  async freshClientPreferencesScope(): Promise<string | undefined> {
    const pending = this.reload(true);
    const generation = this.#generation;
    await pending;

    if (this.#generation === generation && this.#scopeGeneration === generation) return this.clientPreferencesScope;
  }

  async #read(generation: number) {
    try {
      const value = await requestJson("GET", "/api/gateway-capabilities", undefined, 5000, undefined, {
        "x-canopy-migration-notice": "1",
      });

      if (generation !== this.#generation) return false;

      if (
        !isJsonObject(value) ||
        !isString(value["state"]) ||
        !isString(value["message"]) ||
        !Array.isArray(value["methods"])
      )
        throw new Error("Could not read gateway capabilities");
      const state = value["state"];

      if (value["serverSqliteMigration"] !== undefined) this.verified = false;
      const migration = readServerMigration(value["serverSqliteMigration"]);

      if (this.migration && state === "ready" && !migration) {
        // Re-run the original route loads and discard private read models from before the migration.
        location.reload();

        return true;
      }

      if (migration) this.migration = migration;
      this.state = state;

      if (migration || state === "pairing") this.verified = false;
      else if (state !== "unavailable") this.verified = ["ready", "gateway-update", "app-update"].includes(state);
      this.localDesktop = value["localDesktop"] === true;
      this.remoteDesktop = value["remoteDesktop"] === true;

      if (isString(value["clientPreferencesScope"])) {
        // Another gateway, or none: lists and a new-thread seed from the previous one must not show, page on or land.
        if (this.clientPreferencesScope !== value["clientPreferencesScope"]) newThreadSeed.drop();
        setTrackedScope(value["clientPreferencesScope"]);
        this.clientPreferencesScope = value["clientPreferencesScope"];

        if (state === "ready" && this.verified && !this.migration) this.#scopeGeneration = generation;
      }

      if (this.state !== "unavailable") this.webLag = isString(value["webLag"]) ? value["webLag"] : "";

      if (this.state === "pairing") {
        queries.forget((key) => key.startsWith("GetPullRequest:") || key.startsWith("ListThreadPullRequests:"));
        threadCache.clear();
        botCache.clear();
        clearHistory();
        resetTrackedFeeds();
        newThreadSeed.drop();
      }

      this.message = value["message"];

      // An outage says nothing about feature support. Keep the last successful negotiation.
      if (value["pushRelaySettings"] === true || value["pushRelaySettings"] === false)
        this.pushRelaySettings = value["pushRelaySettings"];

      if (this.state !== "unavailable") {
        const methods = value["legacyCapabilities"] === true ? undefined : value["methods"].filter(isString);

        if (!methods || !this.methods || !sameItems(this.methods, methods)) this.methods = methods;

        if (state === "ready") this.#lastReady = Date.now();
        this.negotiated = true;
        this.gatewayRole = isString(value["gatewayRole"]) ? value["gatewayRole"] : "";
        this.linkedComputers = value["linkedComputers"] === true;
        this.offerOnboarding = value["offerOnboarding"] === true;
        this.independentBotGroups = value["independentBotGroups"] === true;
        this.archiveWorkerFilter = value["archiveWorkerFilter"] === true;
        this.botMascotReferenceImage = value["botMascotReferenceImage"] === true;
      }
    } catch {
      if (generation === this.#generation) this.state = "unavailable";
    }

    return false;
  }
  connect() {
    this.verified = false;
    let timer: ReturnType<typeof setTimeout>;
    let active = true;

    const refresh = (fresh = false) => {
      clearTimeout(timer);

      if (!active) return;

      void this.reload(fresh).then(() => {
        if (!active) return;
        clearTimeout(timer);
        timer = setTimeout(
          refreshVisible,
          this.state === "unavailable"
            ? 3000
            : this.migration
              ? 30_000
              : this.state === "ready"
                ? FALLBACK_MS
                : RESUME_MS,
        );
      });
    };

    const refreshVisible = () => {
      if (!document.hidden) refresh();
      else this.#lastReady = 0;
    };

    const resume = () => {
      if (this.state !== "ready" || !this.verified || this.migration || Date.now() - this.#lastReady >= RESUME_MS)
        refreshVisible();
    };

    const blocked = () => {
      if (this.localDesktop || (!this.verified && this.#pending)) return;
      this.verified = false;
      refresh(true);
    };

    refresh();
    window.addEventListener(migrationEvent, blocked);
    window.addEventListener("online", refreshVisible);
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);

    return () => {
      active = false;
      this.#generation++;
      this.#pending = undefined;
      clearTimeout(timer);
      window.removeEventListener(migrationEvent, blocked);
      window.removeEventListener("online", refreshVisible);
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }
}

const KEY = Symbol("gateway-capabilities");
export const provideGatewayCapabilities = (value: GatewayCapabilities) => setContext(KEY, value);
export const useGatewayCapabilities = () => getContext<GatewayCapabilities | undefined>(KEY);
