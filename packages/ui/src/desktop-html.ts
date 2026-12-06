/** Palette-only contract: structurally compatible with the domain visual theme. */
export interface DesktopHtmlTheme {
  readonly mode: "light" | "dark";
  readonly scale: number;
  readonly colors: Readonly<
    Record<
      | "canvas"
      | "surface"
      | "panel"
      | "hover"
      | "ink"
      | "muted"
      | "border"
      | "accent"
      | "action"
      | "action-hover"
      | "on-accent"
      | "info"
      | "success"
      | "warning"
      | "danger",
      string
    >
  >;
}

export interface DesktopHtmlMount {
  /** Unique per mount; events and commands belong to the invoking application window. */
  readonly id: string;
  readonly specJson: string;
  readonly title: string;
  readonly theme?: DesktopHtmlTheme;
}

export type DesktopHtmlHostMessage =
  | { readonly type: "theme"; readonly theme: DesktopHtmlTheme }
  | { readonly type: "visibility"; readonly visible: boolean }
  | { readonly type: "reduced_motion"; readonly reduced: boolean }
  | { readonly type: "reset" };

export interface DesktopHtmlCommand {
  readonly type: "host";
  readonly message: DesktopHtmlHostMessage;
}

export type DesktopHtmlEvent = { readonly id: string } & (
  | { readonly type: "height"; readonly height: number }
  | { readonly type: "error"; readonly message: string }
  | { readonly type: "escape" }
  | { readonly type: "replaced" }
);
