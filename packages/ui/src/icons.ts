import type { IconName } from "@canopy/domain/design/icon-names";

/**
 * Tabler outline, MIT — @iconify-json/tabler 1.2.43 (24-unit geometry).
 * Source: https://github.com/tabler/tabler-icons; notice: ../THIRD_PARTY_NOTICES.md.
 * bolt-double uses Griddy Icons flash-double (MIT), with its original filled outline.
 * Values contain only validated inert path data; comments name the upstream glyph.
 */
export const icons = {
  // accessible
  accessible: [
    "M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0",
    "m10 16.5l2-3l2 3m-2-3v-2l3-1m-6 0l3 1",
    "M11.5 7.5a.5.5 0 1 0 1 0a.5.5 0 1 0-1 0",
  ],
  // text-wrap
  "text-wrap": ["M4 6h16M4 18h5m-5-6h13a3 3 0 0 1 0 6h-4m3-3l-3 3l3 3"],
  // space
  space: ["M4 10v4h16v-4"],
  // file-tree
  "file-tree": ["M9 6h11M12 12h8m-8 6h8M4 4v14a1 1 0 0 0 1 1h3M4 12h4M4 6h1"],
  // hourglass-high
  hourglass: ["M6 3h12m-12 18h12M7 3v4a5 5 0 0 0 10 0V3M7 21v-4a5 5 0 0 1 10 0v4"],
  // eye
  eye: ["M10 12a2 2 0 1 0 4 0a2 2 0 0 0-4 0", "M21 12q-3.6 6-9 6t-9-6q3.6-6 9-6t9 6"],
  // eye-off
  "eye-slash": [
    "M10.585 10.587a2 2 0 0 0 2.829 2.828",
    "M16.681 16.673A8.7 8.7 0 0 1 12 18q-5.4 0-9-6q1.908-3.18 4.32-4.674m2.86-1.146A9 9 0 0 1 12 6q5.4 0 9 6q-1 1.665-2.138 2.87M3 3l18 18",
  ],
  // clipboard-text
  "clipboard-document": [
    "M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2",
    "M9 5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2m0 7h6m-6 4h6",
  ],
  // star
  star: ["m12 17.75l-6.172 3.245l1.179-6.873l-5-4.867l6.9-1l3.086-6.253l3.086 6.253l6.9 1l-5 4.867l1.179 6.873z"],
  // arrow-back-up
  "arrow-uturn-left": ["m9 14l-4-4l4-4", "M5 10h11a4 4 0 1 1 0 8h-1"],
  // power: restart to apply a downloaded update
  power: ["M7 6a7.75 7.75 0 1 0 10 0m-5-2v8"],
  // repeat: retry a failed update (the circular arrow-path stays Check now)
  repeat: ["M4 12V9a3 3 0 0 1 3-3h13m-3-3l3 3l-3 3m3 3v3a3 3 0 0 1-3 3H4m3 3l-3-3l3-3"],
  // check
  check: ["m5 12l5 5L20 7"],
  // circle-check
  "check-circle": ["M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0", "m9 12l2 2l4-4"],
  // x
  "x-mark": ["M18 6L6 18M6 6l12 12"],
  // circle-x
  "x-circle": ["M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0m7-2l4 4m0-4l-4 4"],
  // chevron-down
  "chevron-down": ["m6 9l6 6l6-6"],
  // chevron-right
  "chevron-right": ["m9 6l6 6l-6 6"],
  // selector
  "chevron-up-down": ["m8 9l4-4l4 4m0 6l-4 4l-4-4"],
  // menu
  "bars-2": ["M4 8h16M4 16h16"],
  // menu-2
  "bars-3": ["M4 6h16M4 12h16M4 18h16"],
  // sort-descending
  "sort-descending": ["M4 6h9m-9 6h7m-7 6h7m4-3l3 3l3-3m-3-9v12"],
  // plus
  plus: ["M12 5v14m-7-7h14"],
  // terminal-2
  "command-line": ["m8 9l3 3l-3 3m5 0h3", "M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"],
  // file-text
  "document-text": [
    "M14 3v4a1 1 0 0 0 1 1h4",
    "M17 21H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7l5 5v11a2 2 0 0 1-2 2M9 9h1m-1 4h6m-6 4h6",
  ],
  // file-diff
  "file-diff": [
    "M14 3v4a1 1 0 0 0 1 1h4",
    "M17 21H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7l5 5v11a2 2 0 0 1-2 2m-5-11v4m-2-2h4m-4 5h4",
  ],
  // file-type-pdf
  "file-pdf": [
    "M14 3v4a1 1 0 0 0 1 1h4",
    "M5 12V5a2 2 0 0 1 2-2h7l5 5v4M5 18h1.5a1.5 1.5 0 0 0 0-3H5v6m12-3h2m1-3h-3v6m-6-6v6h1a2 2 0 0 0 2-2v-2a2 2 0 0 0-2-2z",
  ],
  // table
  "table-cells": ["M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zm0 5h18M10 3v18"],
  // music
  "musical-note": ["M3 17a3 3 0 1 0 6 0a3 3 0 0 0-6 0m10 0a3 3 0 1 0 6 0a3 3 0 0 0-6 0", "M9 17V4h10v13M9 8h10"],
  // edit
  "pencil-square": [
    "M7 7H6a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-1",
    "M20.385 6.585a2.1 2.1 0 0 0-2.97-2.97L9 12v3h3zM16 5l3 3",
  ],
  // tool
  wrench: ["M7 10h3V7L6.5 3.5a6 6 0 0 1 8 8l6 6a2 2 0 0 1-3 3l-6-6a6 6 0 0 1-8-8z"],
  // world
  "globe-alt": [
    "M3 12a9 9 0 1 0 18 0a9 9 0 0 0-18 0m.6-3h16.8M3.6 15h16.8",
    "M11.5 3a17 17 0 0 0 0 18m1-18a17 17 0 0 1 0 18",
  ],
  // bulb
  "light-bulb": [
    "M3 12h1m8-9v1m8 8h1M5.6 5.6l.7.7m12.1-.7l-.7.7M9 16a5 5 0 1 1 6 0a3.5 3.5 0 0 0-1 3a2 2 0 0 1-4 0a3.5 3.5 0 0 0-1-3m.7 1h4.6",
  ],
  // list-details
  "queue-list": [
    "M13 5h8m-8 4h5m-5 6h8m-8 4h5M3 5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zm0 10a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z",
  ],
  // sparkles
  sparkles: [
    "M16 18a2 2 0 0 1 2 2a2 2 0 0 1 2-2a2 2 0 0 1-2-2a2 2 0 0 1-2 2m0-12a2 2 0 0 1 2 2a2 2 0 0 1 2-2a2 2 0 0 1-2-2a2 2 0 0 1-2 2M9 18a6 6 0 0 1 6-6a6 6 0 0 1-6-6a6 6 0 0 1-6 6a6 6 0 0 1 6 6",
  ],
  // cpu
  "cpu-chip": [
    "M5 6a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1z",
    "M9 9h6v6H9zm-6 1h2m-2 4h2m5-11v2m4-2v2m7 5h-2m2 4h-2m-5 7v-2m-4 2v-2",
  ],
  // server
  server: [
    "M3 7a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v2a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3zm0 8a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v2a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3zm4-7v.01M7 16v.01",
  ],
  // folder
  folder: ["M5 4h4l3 3h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2"],
  // folder-plus
  "folder-plus": ["M12 19H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h4l3 3h7a2 2 0 0 1 2 2v3.5M16 19h6m-3-3v6"],
  // folder-open
  "folder-open": [
    "m5 19l2.757-7.351A1 1 0 0 1 8.693 11H21a1 1 0 0 1 .986 1.164l-.996 5.211A2 2 0 0 1 19.026 19za2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h4l3 3h7a2 2 0 0 1 2 2v2",
  ],
  // refresh
  "arrow-path": ["M20 11A8.1 8.1 0 0 0 4.5 9M4 5v4h4m-4 4a8.1 8.1 0 0 0 15.5 2m.5 4v-4h-4"],
  // arrow-down
  "arrow-down": ["M12 5v14m6-6l-6 6m-6-6l6 6"],
  // arrows-minimize
  "arrows-pointing-in": [
    "M5 9h4V5",
    "M3 3l6 6",
    "M5 15h4v4",
    "M3 21l6-6",
    "M19 9h-4V5",
    "M15 9l6-6",
    "M19 15h-4v4",
    "M15 15l6 6",
  ],
  "arrows-pointing-out": [
    "M4 8V4h4",
    "M4 4l5 5",
    "M20 8V4h-4",
    "M20 4l-5 5",
    "M4 16v4h4",
    "M4 20l5-5",
    "M20 16v4h-4",
    "M20 20l-5-5",
  ],
  "arrow-down-tray": ["M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2", "m7 11l5 5l5-5", "M12 4v12"],
  share: ["M12 15V3m-4 4 4-4 4 4", "M8 9H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2h-2"],
  // arrow-left
  "arrow-left": ["M5 12h14M5 12l6 6m-6-6l6-6"],
  // player-stop
  stop: ["M5 7a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z"],
  // send
  "paper-airplane": ["M10 14L21 3m0 0l-6.5 18a.55.55 0 0 1-1 0L10 14l-7-3.5a.55.55 0 0 1 0-1z"],
  // alert-triangle
  "exclamation-triangle": [
    "M12 9v4m-1.637-9.409L2.257 17.125a1.914 1.914 0 0 0 1.636 2.871h16.214a1.914 1.914 0 0 0 1.636-2.87L13.637 3.59a1.914 1.914 0 0 0-3.274 0M12 16h.01",
  ],
  // alert-circle
  "exclamation-circle": ["M3 12a9 9 0 1 0 18 0a9 9 0 0 0-18 0m9-4v4m0 4h.01"],
  // info-circle
  "information-circle": ["M3 12a9 9 0 1 0 18 0a9 9 0 0 0-18 0m9-3h.01", "M11 12h1v4h1"],
  // help-circle
  "question-mark-circle": [
    "M3 12a9 9 0 1 0 18 0a9 9 0 0 0-18 0m9 4v.01",
    "M12 13a2 2 0 0 0 .914-3.782a1.98 1.98 0 0 0-2.414.483",
  ],
  // shield-check
  "shield-check": [
    "M11.46 20.846A12 12 0 0 1 3.5 6A12 12 0 0 0 12 3a12 12 0 0 0 8.5 3a12 12 0 0 1-.09 7.06M15 19l2 2l4-4",
  ],
  // hand-stop
  "hand-raised": [
    "M8 13V5.5a1.5 1.5 0 0 1 3 0V12m0-6.5v-2a1.5 1.5 0 1 1 3 0V12m0-6.5a1.5 1.5 0 0 1 3 0V12",
    "M17 7.5a1.5 1.5 0 0 1 3 0V16a6 6 0 0 1-6 6h-2h.208a6 6 0 0 1-5.012-2.7L7 19q-.468-.718-3.286-5.728a1.5 1.5 0 0 1 .536-2.022a1.87 1.87 0 0 1 2.28.28L8 13",
  ],
  // player-pause
  pause: [
    "M6 6a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1zm8 0a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1z",
  ],
  // player-play
  play: ["M7 4v16l13-8z"],
  // flag
  flag: ["M5 5a5 5 0 0 1 7 0a5 5 0 0 0 7 0v9a5 5 0 0 1-7 0a5 5 0 0 0-7 0zm0 16v-7"],
  // circle-dot
  "circle-dot": ["M11 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0", "M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0"],
  // bell
  bell: ["M10 5a2 2 0 1 1 4 0a7 7 0 0 1 4 6v3a4 4 0 0 0 2 3H4a4 4 0 0 0 2-3v-3a7 7 0 0 1 4-6M9 17v1a3 3 0 0 0 6 0v-1"],
  // clock
  clock: ["M3 12a9 9 0 1 0 18 0a9 9 0 0 0-18 0", "M12 7v5l3 3"],
  // wifi
  signal: [
    "M12 18h.01m-2.838-2.828a4 4 0 0 1 5.656 0m-8.485-2.829a8 8 0 0 1 11.314 0",
    "M3.515 9.515c4.686-4.687 12.284-4.687 17 0",
  ],
  // wifi-off
  "signal-slash": [
    "M12 18h.01m-2.838-2.828a4 4 0 0 1 5.656 0m-8.485-2.829a7.96 7.96 0 0 1 3.864-2.14m4.163.155a8 8 0 0 1 3.287 2M3.515 9.515A12 12 0 0 1 7.059 7.06m3.101-.92a12 12 0 0 1 10.325 3.374M3 3l18 18",
  ],
  // user
  user: ["M8 7a4 4 0 1 0 8 0a4 4 0 0 0-8 0M6 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2"],
  // arrows-exchange
  "arrows-right-left": ["M7 10h14l-4-4m0 8H3l4 4"],
  // files
  "document-duplicate": [
    "M15 3v4a1 1 0 0 0 1 1h4",
    "M18 17h-7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4l5 5v7a2 2 0 0 1-2 2",
    "M16 17v2a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h2",
  ],
  // photo
  photo: [
    "M15 8h.01M3 6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3z",
    "m3 16l5-5c.928-.893 2.072-.893 3 0l5 5",
    "m14 14l1-1c.928-.893 2.072-.893 3 0l3 3",
  ],
  // archive
  "archive-box": [
    "M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2m2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8m-9 4h4",
  ],
  // code
  "code-bracket": ["m7 8l-4 4l4 4m10-8l4 4l-4 4M14 4l-4 16"],
  // search
  "magnifying-glass": ["M3 10a7 7 0 1 0 14 0a7 7 0 1 0-14 0m18 11l-6-6"],
  // flask
  flask: ["M9 3h6M10 9h4M10 3v6l-4 11a.7 .7 0 0 0 .5 1h11a.7 .7 0 0 0 .5 -1l-4 -11v-6"],
  // bolt
  bolt: ["M13 3v7h6l-8 11v-7H5z"],
  // Griddy Icons: flash-double
  "bolt-double": [
    "m12.23 20.71 1.035 1.085h.005l9.37-8.905a1.246 1.246 0 0 0-.51-2.105l-4.505-1.32.73-6.805a1.246 1.246 0 0 0-.684-1.25 1.23 1.23 0 0 0-1.41.2l-2.52 2.34 1.02 1.1 2.03-1.885-.796 7.39 5.29 1.55-9.055 8.605Zm-5.89 1.86c.175.085.365.13.555.13.315 0 .62-.115.86-.345l8.885-8.465c.325-.31.455-.76.35-1.2a1.24 1.24 0 0 0-.865-.905l-4.505-1.32.73-6.78a1.24 1.24 0 0 0-.69-1.255 1.24 1.24 0 0 0-1.415.215l-8.88 8.46a1.246 1.246 0 0 0 .51 2.105l4.505 1.31-.73 6.795a1.24 1.24 0 0 0 .69 1.255Zm1.665-9.145L2.71 11.89l8.075-7.69-.79 7.35 5.295 1.55-8.075 7.695.79-7.37Z",
  ],
  // minus
  minus: ["M5 12h14"],
  // square
  square: ["M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"],
  // dots
  "ellipsis-horizontal": [
    "M4 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0m7 0a1 1 0 1 0 2 0a1 1 0 1 0-2 0m7 0a1 1 0 1 0 2 0a1 1 0 1 0-2 0",
  ],
  // external-link
  "arrow-top-right-on-square": ["M12 6H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6m-7 1l9-9m-5 0h5v5"],

  window: ["M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm-1 5h18M7 7.5h.01m3 0h.01"],
  // Simple Icons GitHub (CC0), reused for the GitHub connector mark.
  github: [
    "M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12",
  ],
  // plug
  plug: ["M9.785 6L18 14.215l-2.054 2.054a5.81 5.81 0 1 1-8.215-8.215zM4 20l3.5-3.5M15 4l-3.5 3.5M20 9l-3.5 3.5"],
  // link
  link: [
    "m9 15l6-6m-4-3l.463-.536a5 5 0 0 1 7.071 7.072L18 13m-5 5l-.397.534a5.07 5.07 0 0 1-7.127 0a4.97 4.97 0 0 1 0-7.071L6 11",
  ],
  // users
  "user-group": [
    "M5 7a4 4 0 1 0 8 0a4 4 0 1 0-8 0M3 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2m1-17.87a4 4 0 0 1 0 7.75M21 21v-2a4 4 0 0 0-3-3.85",
  ],
  // device-desktop
  "computer-desktop": ["M3 5a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zm4 15h10m-8-4v4m6-4v4"],
  // device-mobile
  "device-mobile": ["M7 4a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1zm4 0h2m-1 13v.01"],
  keyboard: [
    "M4 6h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z",
    "M7 10h.01M10.33 10h.01M13.66 10h.01M17 10h.01M7 14h.01M10 14h4m3 0h.01",
  ],
  // corner-up-right
  "arrow-turn-up-right": ["M6 18v-6a3 3 0 0 1 3-3h10l-4-4m0 8l4-4"],
  // corner-down-right
  "arrow-turn-down-right": ["M6 6v6a3 3 0 0 0 3 3h10l-4-4m0 8l4-4"],
  // stack-2
  "square-2-stack": ["M12 4L4 8l8 4l8-4zm-8 8l8 4l8-4M4 16l8 4l8-4"],
  // settings
  "cog-6-tooth": [
    "M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 0 0-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 0 0-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 0 0-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 0 0-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 0 0 1.066-2.573c-.94-1.543.826-3.31 2.37-2.37c1 .608 2.296.07 2.572-1.065",
    "M9 12a3 3 0 1 0 6 0a3 3 0 0 0-6 0",
  ],
  // layout-sidebar
  sidebar: ["M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zm5-2v16"],
  // layout-sidebar-right
  "view-columns": ["M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zm11-2v16"],
  // layout-sidebar-right
  "panel-right": ["M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zm11-2v16"],
  // sun
  sun: [
    "M8 12a4 4 0 1 0 8 0a4 4 0 1 0-8 0m-5 0h1m8-9v1m8 8h1m-9 8v1M5.6 5.6l.7.7m12.1-.7l-.7.7m0 11.4l.7.7m-12.1-.7l-.7.7",
  ],
  // moon
  moon: ["M12 3h.393a7.5 7.5 0 0 0 7.92 12.446A9 9 0 1 1 12 2.992z"],
  // arrow-up
  "arrow-up": ["M12 5v14m6-8l-6-6m-6 6l6-6"],
  // palette
  swatch: [
    "M12 21a9 9 0 0 1 0-18c4.97 0 9 3.582 9 8c0 1.06-.474 2.078-1.318 2.828S17.693 15 16.5 15H14a2 2 0 0 0-1 3.75A1.3 1.3 0 0 1 12 21",
    "M7.5 10.5a1 1 0 1 0 2 0a1 1 0 1 0-2 0m4-3a1 1 0 1 0 2 0a1 1 0 1 0-2 0m4 3a1 1 0 1 0 2 0a1 1 0 1 0-2 0",
  ],
  // shield-exclamation
  "shield-exclamation": [
    "M15.04 19.745c-.942.551-1.964.976-3.04 1.255A12 12 0 0 1 3.5 6A12 12 0 0 0 12 3a12 12 0 0 0 8.5 3a12 12 0 0 1 .195 6.015M19 16v3m0 3v.01",
  ],
  // shield-off
  "shield-off": [
    "M17.67 17.667a12 12 0 0 1-5.67 3.333a12 12 0 0 1-8.5-15c.794.036 1.583-.006 2.357-.124m3.128-.926a11.997 11.997 0 0 0 3.015-1.95a12 12 0 0 0 8.5 3a12 12 0 0 1-1.116 9.376",
    "M3 3l18 18",
  ],
  // lock
  "lock-closed": [
    "M5 13a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z",
    "M11 16a1 1 0 1 0 2 0a1 1 0 0 0-2 0m-3-5V7a4 4 0 1 1 8 0v4",
  ],
  // messages
  "chat-bubble-left-right": [
    "m21 14l-3-3h-7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1zm-7 1v2a1 1 0 0 1-1 1H6l-3 3V11a1 1 0 0 1 1-1h2",
  ],
  // mood-smile
  "face-smile": ["M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0m6-2h.01M15 10h.01", "M9.5 15a3.5 3.5 0 0 0 5 0"],
  // microphone
  microphone: ["M9 5a3 3 0 0 1 3-3a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3a3 3 0 0 1-3-3z", "M5 10a7 7 0 0 0 14 0M8 21h8m-4-4v4"],
  // paperclip
  "paper-clip": ["m15 7l-6.5 6.5a1.5 1.5 0 0 0 3 3L18 10a3 3 0 0 0-6-6l-6.5 6.5a4.5 4.5 0 0 0 9 9L21 13"],
  // trash
  trash: ["M4 7h16m-10 4v6m4-6v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3"],
  // ban
  "no-symbol": ["M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0m2.7-6.3l12.6 12.6"],
  // message-circle
  "chat-bubble-left": [
    "m3 20l1.3-3.9C1.976 12.663 2.874 8.228 6.4 5.726c3.526-2.501 8.59-2.296 11.845.48c3.255 2.777 3.695 7.266 1.029 10.501S11.659 20.922 7.7 19z",
  ],
  // calendar
  "calendar-days": [
    "M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zm12-4v4M8 3v4m-4 4h16m-9 4h1m0 0v3",
  ],
  // refresh
  "arrow-path-rounded-square": ["M20 11A8.1 8.1 0 0 0 4.5 9M4 5v4h4m-4 4a8.1 8.1 0 0 0 15.5 2m.5 4v-4h-4"],
  // dots-vertical
  "ellipsis-vertical": [
    "M11 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0m0 7a1 1 0 1 0 2 0a1 1 0 1 0-2 0m0-14a1 1 0 1 0 2 0a1 1 0 1 0-2 0",
  ],
  // message
  "chat-bubble-bottom-center-text": [
    "M8 9h8m-8 4h6m4-9a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-5l-5 3v-3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z",
  ],
  // chevron-left
  "chevron-left": ["m15 6l-6 6l6 6"],
  // filter
  funnel: ["M4 4h16v2.172a2 2 0 0 1-.586 1.414L15 12v7l-6 2v-8.5L4.52 7.572A2 2 0 0 1 4 6.227z"],
  // copy
  copy: [
    "M7 9.667A2.667 2.667 0 0 1 9.667 7h8.666A2.667 2.667 0 0 1 21 9.667v8.666A2.667 2.667 0 0 1 18.333 21H9.667A2.667 2.667 0 0 1 7 18.333z",
    "M4.012 16.737A2 2 0 0 1 3 15V5c0-1.1.9-2 2-2h10c.75 0 1.158.385 1.5 1",
  ],
  // check
  copied: ["m5 12l5 5L20 7"],
  // git-branch
  "git-branch": [
    "M5 18a2 2 0 1 0 4 0a2 2 0 1 0-4 0M5 6a2 2 0 1 0 4 0a2 2 0 1 0-4 0m10 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0",
    "M7 8v8m2 2h6a2 2 0 0 0 2-2v-5m-3 3l3-3l3 3",
  ],
  // git-fork
  "git-fork": [
    "M10 18a2 2 0 1 0 4 0a2 2 0 1 0-4 0M5 6a2 2 0 1 0 4 0a2 2 0 1 0-4 0m10 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0",
    "M7 8v2a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2V8m-5 4v4",
  ],
  // git-pull-request
  "git-pull-request": [
    "M4 18a2 2 0 1 0 4 0a2 2 0 1 0-4 0M4 6a2 2 0 1 0 4 0a2 2 0 1 0-4 0m12 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0M6 8v8",
    "M11 6h5a2 2 0 0 1 2 2v8",
    "m14 9l-3-3l3-3",
  ],
  // git-pull-request-draft
  "git-pull-request-draft": [
    "M4 18a2 2 0 1 0 4 0a2 2 0 1 0-4 0M4 6a2 2 0 1 0 4 0a2 2 0 1 0-4 0m12 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0M6 8v8m12-5h.01M18 6h.01",
  ],
  // git-pull-request-closed
  "git-pull-request-closed": [
    "M4 18a2 2 0 1 0 4 0a2 2 0 1 0-4 0M4 6a2 2 0 1 0 4 0a2 2 0 1 0-4 0m12 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0M6 8v8m12-5v5M16 4l4 4m0-4l-4 4",
  ],
  // git-merge
  "git-merge": [
    "M5 18a2 2 0 1 0 4 0a2 2 0 1 0-4 0M5 6a2 2 0 1 0 4 0a2 2 0 1 0-4 0m10 6a2 2 0 1 0 4 0a2 2 0 1 0-4 0M7 8v8",
    "M7 8a4 4 0 0 0 4 4h4",
  ],
} as const satisfies Record<IconName, readonly string[]>;

/** 2.25 SVG units = 1.5 CSS pixels at the default 16px size. */
export const iconStyle = { viewBox: "0 0 24 24", strokeWidth: 2.25 } as const;

export type { IconName };

/** Filled glyphs use their original geometry without an added stroke. */
export const filledIcons: ReadonlySet<IconName> = new Set<IconName>(["bolt-double", "github"]);
