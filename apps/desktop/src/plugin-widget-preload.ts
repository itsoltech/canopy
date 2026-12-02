import { ipcRenderer } from "electron";
import { desktopPluginWidgetRasterSize } from "@canopy/ui/desktop";
import { pluginWidgetChannels } from "./plugin-widget-channels.ts";

let latest = 0;

// Only the main process can send this payload. The page has no script and no bridged API.
ipcRenderer.on(pluginWidgetChannels.paint, (_event, png: string) => {
  const revision = ++latest;
  const image = new Image();
  image.alt = "";
  image.draggable = false;
  image.src = png;

  const clear = () => {
    if (revision === latest) document.querySelector("img")?.removeAttribute("src");
  };

  void image.decode().then(() => {
    if (revision !== latest) return;

    if (image.naturalWidth === desktopPluginWidgetRasterSize && image.naturalHeight === desktopPluginWidgetRasterSize)
      document.querySelector("img")?.replaceWith(image);
    else clear();
  }, clear);
});
