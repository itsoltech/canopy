export const pluginWidgetChannels = {
  setFrames: "canopy:plugin-widget-set-frames",
  displays: "canopy:plugin-widget-displays",
  displaysChanged: "canopy:plugin-widget-displays-changed",
  paint: "canopy:plugin-widget-paint",
};

export const pluginWidgetPngPrefix = "data:image/png;base64,";
export const pluginWidgetsSupported = process.platform === "darwin" || process.platform === "win32";
