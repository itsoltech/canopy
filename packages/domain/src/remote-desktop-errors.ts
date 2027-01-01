export const desktopUpdateRequired =
  "Update Canopy on the target computer for this desktop action. No action was sent.";

/** Workers and gateways exchange only these messages. Native errors can contain input, paths and window titles. */
export const desktopError = {
  busy: "The desktop is busy. No action was sent. Wait for the current operation to finish.",
  focus:
    "Agent Desktop could not confirm focus on the exact window. Check window_id with desktop_list_windows. Use desktop_focus_window if permitted or ask the owner to focus it. Verify the window before sending keys.",
  ambiguous:
    "More than one target matched. Use desktop_list_windows to identify the window_id and take a fresh snapshot. Ask the owner if the target is still unclear.",
  stale:
    "The reference is stale or missing. Take a fresh snapshot of the intended window and use its qualified ref_id.",
  app: "Agent Desktop could not find the app. Check its exact name with desktop_list_apps.",
  launch:
    "Choose an installed desktop app by its exact display name or registered .desktop ID. Paths and commands are blocked.",
  window: "Agent Desktop could not verify the window. Check the app and window_id with desktop_list_windows.",
  locked:
    "The desktop is locked. If allow_locked_use is enabled, use desktop_background with the exact app name for supported actions. Otherwise wait with desktop_session_state. Verify the last action before continuing.",
  offConsole: "The desktop session is unavailable. Ask the owner to return to the session and verify the last action.",
  inaccessible: "The app has no accessible window. Ask the owner to check the app and its Accessibility permissions.",
  covered: "Another window covers the target. Use desktop_snapshot with its window_id to read the controls.",
  denied: "Agent Desktop denied access. Stop and tell the owner. Do not retry or bypass the restriction.",
  foreground:
    "This action needs foreground access. Stop and ask the owner to check Allow physical input. Do not bypass the restriction.",
  backgroundClick:
    "Click not sent. Unless background-only, use snapshot then click on the same worker and window. Match the control again, use the new qualified target and verify with another snapshot.",
  backgroundSetValue:
    "Edit not sent. Unless background-only, use snapshot then fill on the same worker and window. Match the field again, use the new qualified target and verify with another snapshot.",
  backgroundLocked:
    "The locked Mac blocked foreground access. Wait for unlock with desktop_session_state (wait_ms=30000), then list windows and verify the target and last outcome.",
  inertScroll:
    "This control did not scroll. Do not repeat the scroll. Take a fresh snapshot and check for a scrollable parent or use desktop_scroll_to on the intended item.",
  unsupportedControl:
    "This control does not support the requested action. Do not repeat it. Take a fresh snapshot and choose a supported action or control.",
  arguments: "Agent Desktop rejected the arguments. Check the tool's input schema with operation catalog.",
  unsupported: "This action is unavailable on the target computer. Check the available tools with operation catalog.",
  timeout: "The app did not respond in time. Wait for it to respond and verify the last action. Do not repeat it.",
  image: "Agent Desktop did not return a valid PNG within the 4 MiB limit. Try a snapshot of the intended window.",
  uncertain: "The desktop action may have taken effect. Do not repeat it. Check the app before continuing.",
  malformed:
    "Agent Desktop returned an invalid result. The outcome is unknown. Check the app and do not repeat the action.",
} as const;

export type DesktopError = (typeof desktopError)[keyof typeof desktopError];

export const remoteDesktopErrors: ReadonlySet<string> = new Set([
  desktopUpdateRequired,
  ...Object.values(desktopError),
]);
