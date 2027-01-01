/** Optional, capability-limited Electron bridge. No filesystem, secrets or generic IPC. */
import type { DeckCommand, DeckReply } from "./stream-deck.ts";
import type { ProviderKey } from "./providers.ts";
import type { ThemeAccent, ThemeName } from "./themes.ts";
import type { DesktopHtmlMount, DesktopHtmlCommand, DesktopHtmlEvent } from "./desktop-html.ts";

export type {
  DesktopHtmlTheme,
  DesktopHtmlMount,
  DesktopHtmlHostMessage,
  DesktopHtmlCommand,
  DesktopHtmlEvent,
} from "./desktop-html.ts";

export { isDesktopActivityRoute, isDesktopRoute } from "./desktop-route.ts";

export const maxActivityNotchItems = 24;
export const activityNotchLogoSize = 36;

export interface ActivityNotchProjectMark {
  initials: string;
  foreground: string;
  background: string;
  /** Base64-encoded RGBA pixels of the square project thumbnail. */
  pixels?: string | undefined;
}

export interface ActivityNotchItem {
  path: string;
  state: "working" | "approval" | "answer" | "completed" | "failed";
  title?: string | undefined;
  /** A thread's project, shown above its title like a sidebar row. */
  project?: string | undefined;
  /** Where a thread runs, as in its sidebar row: worker (or linked computer), directory and branch. */
  worker?: string | undefined;
  place?: string | undefined;
  branch?: string | undefined;
  /** The branch's full name for the tooltip and accessible name ("Branch main", "Detached at 3f2a9c1"). */
  branchLabel?: string | undefined;
  provider?: ProviderKey | undefined;
  projectMark?: ActivityNotchProjectMark | undefined;
  botAppearance?: { shape?: string | undefined; color?: string | undefined } | undefined;
}

export const activityNotchEdges = ["top", "right", "bottom", "left"] as const;

export type ActivityNotchEdge = (typeof activityNotchEdges)[number];

/**
 * Where the activity overlay sits on this computer. Offsets are fractions of the display's work area,
 * so a place survives a new resolution or scale. `display` is the Electron display id it was dropped on.
 */
export type ActivityNotchPlacement =
  | { mode: "notch" }
  /** Docked to an edge; `offset` places the tab's center along it, from the left or top. */
  | { mode: "edge"; edge: ActivityNotchEdge; offset: number; display?: number | undefined }
  /** Anywhere in the work area; `x` and `y` place the pill between its leftmost and rightmost position. */
  | { mode: "floating"; x: number; y: number; display?: number | undefined };

/** A connected display an edge tab or a pill can sit on. */
export interface ActivityNotchDisplay {
  id: number;
  /** The system's name for the display; empty when the system gives none. */
  label: string;
  width: number;
  height: number;
  main: boolean;
}

export const desktopPluginWidgetSize = 96;
export const desktopPluginWidgetRasterSize = 192;
export const desktopPluginWidgetFrameMaxLength = 200_000;
export const maxDesktopPluginWidgets = 4;

export interface DesktopPluginWidgetPlacement {
  enabled: boolean;
  display?: number;
  /** Position between the leftmost and rightmost points in the display's work area. */
  x: number;
  /** Position between the topmost and bottommost points in the display's work area. */
  y: number;
}

export interface DesktopPluginWidgetFrame {
  /** Lowercase SHA-256 digest of the installed package. */
  id: string;
  png: string;
  placement: DesktopPluginWidgetPlacement;
}

/** The notch fits the menu bar on a Mac. Windows has no camera to wrap, so its tab sits on the right edge. */
export function defaultActivityNotchPlacement(platform: string): ActivityNotchPlacement {
  return platform === "darwin" ? { mode: "notch" } : { mode: "edge", edge: "right", offset: 0.25 };
}

export interface DesktopAppearance {
  scheme: "system" | "light" | "dark";
  light: ThemeName;
  dark: ThemeName;
  lightAccent?: ThemeAccent | undefined;
  darkAccent?: ThemeAccent | undefined;
  /** Packed token overrides from packThemeColors. An empty string clears the overrides. */
  lightColors?: string | undefined;
  darkColors?: string | undefined;
}

export type DesktopMode = "local" | "remote";

export type DesktopUpdateChannel = "stable" | "beta" | "nightly";

export type QuitShortcut = "press-twice" | "hold" | "immediately";

export interface QuitGuardState {
  phase: "hint" | "holding" | "cancel";
  shortcut: string;
  durationMs: number;
  message?: string;
}

export interface DesktopWindowState {
  zoomFactor: number;
  fullscreen: boolean;
  /** Drives the maximize / restore window control on Windows and Linux. */
  maximized?: boolean;
}

/** A window button drawn by the web UI on Windows and Linux (docs/desktop.md). */
export type DesktopWindowControl = "minimize" | "toggle-maximize" | "close";

export const isDesktopWindowControl = (value: string): value is DesktopWindowControl =>
  value === "minimize" || value === "toggle-maximize" || value === "close";

export interface DesktopUpdateStatus {
  checkIntervalMinutes?: number;
  lastCheckedAt?: number;
  nextCheckAt?: number | undefined;
  version: string;
  buildChannel: DesktopUpdateChannel;
  channel: DesktopUpdateChannel;
  phase: "disabled" | "idle" | "checking" | "downloading" | "downloaded" | "error";
  message: string;
  progress?: number | undefined;
  updateVersion?: string | undefined;
  /** Exact cached version available for explicit installation, including during a newer download. */
  stagedVersion?: string | undefined;
  /** The staged Windows installer needs a manual install on this computer. */
  manualInstall?: "administrator" | "unconfirmed" | undefined;
  error?: string | undefined;
  /** Release checks pause until the public metadata service's rate limit resets. */
  retryAt?: number | undefined;
  changingChannel: boolean;
  releases?: DesktopReleaseNote[] | undefined;
  publishing?: string | undefined;
}

export interface DesktopReleaseNote {
  version: string;
  markdown: string;
}

export interface DesktopAppHistory {
  version: string;
  from: string;
  updated: boolean;
}

export interface DesktopStatus {
  /** Last saved mode selection, without credentials or one-time enrollment fields. */
  configuration?: DesktopSavedConfiguration;
  mode: DesktopMode | null;
  phase: "setup" | "starting" | "running" | "stopping" | "error";
  worker: "offline" | "connecting" | "online";
  /** Enrolled worker running on this desktop, independent of its connection status. */
  workerId?: string | undefined;
  /** The remote gateway has confirmed this app's control stream with the worker credential. */
  workerConfirmed?: boolean;
  clis: { claude: boolean; codex: boolean; grok: boolean; agy: boolean };
  error?: string | undefined;
  needsPairing?: boolean | undefined;
  webUrl?: string;
  gatewayUrl?: string | undefined;
  workerGatewayUrl?: string | undefined;
  allowNetwork: boolean;
  bindHost: string;
}

export type DesktopConfiguration =
  | { mode: "local"; allowNetwork: boolean; bindHost: string }
  | {
      mode: "remote";
      gatewayUrl: string;
      webUrl?: string;
      enrollmentToken?: string;
      gatewayFingerprint?: string;
      pairingInvitation?: string;
      workerGatewayUrl?: string;
    };

export type DesktopSavedConfiguration =
  | Extract<DesktopConfiguration, { mode: "local" }>
  | { mode: "remote"; gatewayUrl: string; workerGatewayUrl?: string };

/** Compare mode fields; a fresh invitation or worker enrollment is always an explicit change. */
export function sameDesktopConfiguration(
  next: DesktopConfiguration,
  saved: DesktopSavedConfiguration | undefined,
): boolean {
  if (!saved || next.mode !== saved.mode) return false;

  if (next.mode === "local") return true;

  if (saved.mode !== "remote") return false;

  if (next.pairingInvitation?.trim() || next.enrollmentToken?.trim() || next.gatewayFingerprint?.trim()) return false;

  try {
    const origins = [
      next.gatewayUrl,
      saved.gatewayUrl,
      next.workerGatewayUrl ?? next.gatewayUrl,
      saved.workerGatewayUrl ?? saved.gatewayUrl,
    ].map((value) => {
      const url = new URL(value);

      if (
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        url.pathname !== "/"
      )
        throw new Error("Invalid gateway origin");

      return url.origin;
    });

    return origins[0] === origins[1] && origins[2] === origins[3];
  } catch {
    return false;
  }
}

export type {
  DesktopMigrationApproval,
  DesktopMigrationBridge,
  DesktopMigrationReview,
  DesktopMigrationStatus,
  DesktopMigrationTarget,
} from "./desktop-migration.ts";

export interface DesktopFileDownload {
  id: string;
  state: "progressing" | "completed" | "cancelled" | "failed";
  receivedBytes: number;
  totalBytes: number;
  bytesPerSecond: number;
}

export type DesktopNotificationPermissionStatus = "default" | "denied" | "granted";

export interface DesktopNotificationPermission {
  status(): Promise<DesktopNotificationPermissionStatus>;
  request(): Promise<DesktopNotificationPermissionStatus>;
}

export interface DesktopBridge {
  usagePing?: {
    enabled(): Promise<boolean>;
    setEnabled(enabled: boolean): Promise<boolean>;
  };
  gatewayMigration?: import("./desktop-migration.ts").DesktopMigrationBridge;
  /** Floats the conversation currently shown in the main window. */
  openConversationWindow?(path: string): Promise<void>;
  /** Opens only the calling thread's automation preview on the current BFF. */
  openPreviewWindow?(path: string): Promise<void>;
  /** Progress from Electron for file links downloaded from this window's BFF. */
  onFileDownload?(listener: (event: DesktopFileDownload) => void): () => void;
  cancelFileDownload?(id: string): void;
  /** Opens untrusted HTML in a separate, network-denied session. Never runs in the app renderer. */
  openAgentHtml?(specJson: string, title: string): Promise<void>;
  /** Prepares a one-use guest for a webview in the calling application window. */
  mountAgentHtml?(input: DesktopHtmlMount): Promise<{ url: string; partition: string }>;
  commandAgentHtml?(id: string, command: DesktopHtmlCommand): Promise<void>;
  stopAgentHtml?(id: string): Promise<void>;
  onAgentHtml?(listener: (event: DesktopHtmlEvent) => void): () => void;
  /** Read-only family enumeration; main validates the application origin and main frame. */
  listFonts?(): Promise<string[]>;
  /** Open a copy of the original 3MF project in a locally installed slicer. */
  slicers?: {
    list(): Promise<Array<{ id: string; name: string }>>;
    open(id: string, filename: string, bytes: Uint8Array): Promise<void>;
  };
  history?: {
    generation?(): Promise<string>;
    read(key: string): Promise<{ generation: string; bytes?: Uint8Array }>;
    write(generation: string, key: string, bytes: Uint8Array): Promise<void>;
    remove(key: string): Promise<void>;
    reconcileBots?(generation: string, availableIds: string[], histories?: Record<string, string>): Promise<void>;
    clear(): Promise<void>;
  };
  /**
   * A native thread or bot alert. Main checks lengths, opens only `/threads/<id>` or `/bots/<id>`
   * and shows each key once across windows (docs/desktop.md).
   */
  showNotification?(notice: {
    key: string;
    title: string;
    body: string;
    path: string;
    sound: boolean;
  }): Promise<boolean>;
  /** Sets the app icon's notification count. Zero clears it. */
  setNotificationBadge?: (count: number) => Promise<void>;
  onStreamDeck?(listener: (command: DeckCommand) => Promise<DeckReply>): () => void;
  /** Replaces the desktop activity list with statuses and internal routes only. */
  setActivityNotch?: (items: readonly ActivityNotchItem[]) => Promise<void>;
  /** This computer's overlay placement. Dragging the overlay changes it too, and main reports each change. */
  activityNotchPlacement?(): Promise<ActivityNotchPlacement>;
  setActivityNotchPlacement?(placement: ActivityNotchPlacement): Promise<ActivityNotchPlacement>;
  onActivityNotchPlacement?(listener: (placement: ActivityNotchPlacement) => void): () => void;
  /** Connected displays; main reports each change, such as a display plugged in or a new resolution. */
  activityNotchDisplays?(): Promise<ActivityNotchDisplay[]>;
  onActivityNotchDisplays?(listener: (displays: ActivityNotchDisplay[]) => void): () => void;
  /** Replaces the click-through desktop widgets using trusted Canvas rasters. */
  pluginWidgets?: {
    setFrames(frames: readonly DesktopPluginWidgetFrame[]): Promise<void>;
    displays(): Promise<ActivityNotchDisplay[]>;
    onDisplays(listener: (displays: ActivityNotchDisplay[]) => void): () => void;
  };
  /** macOS notification authorization for this app bundle. */
  notificationPermission?: DesktopNotificationPermission;
  /** The path of a clicked notification, after main has focused this window. */
  onNotificationClick?(listener: (path: string) => void): () => void;
  /** The native Settings menu also reports whether its keyboard shortcut opened the route. */
  onOpenRoute?(listener: (path: string, keyboard?: boolean) => void): () => void;
  readyForRoutes?(): Promise<void>;
  readonly platform: string;
  /** Bundled icon for the installed desktop channel. */
  readonly startupIcon?: string;
  /** Package version of the running desktop app, including its prerelease suffix. */
  readonly startupVersion?: string;
  /** Local startup palette, also used by the setup page before its first paint. */
  readonly startupAppearance?: DesktopAppearance & { style: string };
  /** Apply local color preferences to native chrome and remember them for startup. */
  setAppearance?(appearance: DesktopAppearance): Promise<void>;
  windowState(): Promise<DesktopWindowState>;
  onWindowState(listener: (state: DesktopWindowState) => void): () => void;
  /** Minimize, maximize / restore or close the calling window (Windows and Linux draw their own buttons). */
  windowControl?(control: DesktopWindowControl): Promise<void>;
  /** Local drafts fence close/quit before services stop; no file contents cross this bridge. */
  setWorkspaceBlocked?(blocked: boolean): Promise<void>;
  onWorkspaceClose?(listener: (action: "close" | "quit") => void): () => void;
  finishWorkspaceClose?(action: "close" | "quit"): Promise<void>;
  status(): Promise<DesktopStatus>;
  /** Only in the bundled setup window. False means the user canceled the restart confirmation. */
  configure(configuration: DesktopConfiguration): Promise<void | boolean>;
  openSettings(): Promise<void>;
  /** Close the mode chooser and focus the existing application without reloading it. */
  closeSettings?(): Promise<void>;
  quitShortcut(): Promise<QuitShortcut>;
  setQuitShortcut(shortcut: QuitShortcut): Promise<QuitShortcut>;
  onQuitShortcut(listener: (shortcut: QuitShortcut) => void): () => void;
  /** Versioned feedback avoids outdated remote overlays saying "again" after the window expires. */
  onQuitGuard(listener: (state: QuitGuardState) => void, overlayVersion?: 1): () => void;
  updates(): Promise<DesktopUpdateStatus>;
  /** This app's device-local history, independent of the selected gateway. */
  appUpdateHistory?(): Promise<DesktopAppHistory>;
  /** Validated public Pages notes, read in main without relaxing the renderer's CSP. */
  releaseNotes?(): Promise<string>;
  setUpdateChannel(channel: DesktopUpdateChannel): Promise<DesktopUpdateStatus>;
  setUpdateCheckInterval?(minutes: number): Promise<DesktopUpdateStatus>;
  checkForUpdates(): Promise<DesktopUpdateStatus>;
  restartToUpdate(): Promise<void>;
  onUpdates(listener: (status: DesktopUpdateStatus) => void): () => void;
  onStatus(listener: (status: DesktopStatus) => void): () => void;
  onEnrollment(
    listener: (prefill: {
      gatewayUrl: string;
      webUrl: string;
      enrollmentToken: string;
      gatewayFingerprint?: string;
    }) => void,
  ): () => void;
  /** Setup subscribes before asking main to deliver a pending deep link. */
  readyForEnrollment(): Promise<void>;
  /** The sign-in that canopy://oauth/callback returned, once; older desktop builds lack it. */
  takeConnectorOAuth?(): Promise<DesktopConnectorOAuth | undefined>;
}

/** Code and state from canopy://oauth/callback; the gateway checks them like a callback. */
export interface DesktopConnectorOAuth {
  state: string;
  code: string;
  error: string;
  issuer: string;
}

declare global {
  interface Window {
    canopyDesktop?: DesktopBridge;
    canopyConversation?: {
      openInMain(): void;
      passClicksThrough?(enabled: boolean): void;
    };
  }
}
