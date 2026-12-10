import { clampVisualHeight, VISUAL_LIMITS, type HostMessage } from "@canopy/domain/visuals";
import { reportEmbedHover } from "#lib/shared/ui/virtual/embed-hover.ts";
import { VisualUnavailable, type FrameHandle, type FrameOptions } from "./frame-host.ts";
import { currentVisualTheme, onVisualThemeChange } from "./visual-theme.ts";

/** Main prepares the isolated guest. The card controls its layout and forwards host preferences. */
export async function mountDesktopHtmlFrame(container: HTMLElement, options: FrameOptions): Promise<FrameHandle> {
  options.signal?.throwIfAborted();
  const { mountAgentHtml, commandAgentHtml, stopAgentHtml, onAgentHtml } = window.canopyDesktop ?? {};

  if (!mountAgentHtml || !commandAgentHtml || !stopAgentHtml || !onAgentHtml)
    throw new VisualUnavailable("Update Canopy to open this visual.");

  const id = crypto.randomUUID();
  const surface = document.createElement("div");
  surface.className = "min-w-0";
  surface.tabIndex = -1;
  let height = clampVisualHeight(options.initialHeight || VISUAL_LIMITS.defaultHeight, options.maxHeight);
  surface.style.height = `${height}px`;
  container.append(surface);

  const lifetime = new AbortController();
  const { signal } = lifetime;
  const stop = () => void stopAgentHtml(id).catch(() => {});

  function destroy() {
    if (signal.aborted) return;
    lifetime.abort();
    reportEmbedHover(surface, false);
    surface.remove();
    stop();
  }

  function fail(message = "Couldn't open this visual.") {
    if (signal.aborted) return;
    destroy();
    options.onError(message);
  }

  const host = (message: HostMessage) => {
    if (!signal.aborted) void commandAgentHtml(id, { type: "host", message }).catch(() => fail());
  };

  const stopEvents = onAgentHtml((event) => {
    if (event.id !== id || signal.aborted) return;

    switch (event.type) {
      case "height": {
        const nextHeight = clampVisualHeight(event.height, options.maxHeight);

        if (height === nextHeight) return;
        height = nextHeight;
        surface.style.height = `${height}px`;
        options.onHeight(height);

        return;
      }

      case "escape":
        if (surface.contains(document.activeElement)) {
          surface.focus({ preventScroll: true });
          options.onEscape?.();
        }

        return;
      case "replaced":
        destroy();
        options.onReplaced?.();

        return;
      case "error":
        fail(event.message);

        return;
    }
  });

  signal.addEventListener("abort", () => stopEvents(), { once: true });
  options.signal?.addEventListener("abort", destroy, { once: true, signal });
  surface.addEventListener("pointerenter", () => reportEmbedHover(surface, true), { signal });
  surface.addEventListener("pointerleave", () => reportEmbedHover(surface, false), { signal });

  try {
    const guest = await mountAgentHtml({
      id,
      specJson: options.specJson,
      title: options.title,
      theme: currentVisualTheme(),
    });

    if (signal.aborted) {
      // A late preparation can finish after the first stop. Release it without attaching a guest.
      stop();
      signal.throwIfAborted();
    }

    const webview = document.createElement("webview");
    webview.className = "flex h-full w-full";
    webview.setAttribute("aria-label", options.title);
    webview.setAttribute("partition", guest.partition);
    webview.setAttribute("src", guest.url);
    surface.append(webview);
    const updateTheme = () => host({ type: "theme", theme: currentVisualTheme() });
    signal.addEventListener("abort", onVisualThemeChange(updateTheme), { once: true });
    updateTheme();
    options.onHeight(height);
  } catch (error) {
    destroy();
    throw error;
  }

  return {
    frame: surface,
    reducedMotion: (reduced) => host({ type: "reduced_motion", reduced }),
    visible: (visible) => {
      surface.inert = !visible;
      host({ type: "visibility", visible });
    },
    reset: () => host({ type: "reset" }),
    destroy,
  };
}
