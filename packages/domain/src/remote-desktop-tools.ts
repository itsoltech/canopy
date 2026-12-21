export const REMOTE_DESKTOP_PERMISSION = "Remote desktop access";

const str = { type: "string" };
export const desktopOperations = ["snapshot", "screenshot", "click", "type", "fill", "press", "open", "close"];

export const desktopFields = {
  worker_id: str,
  operation: { type: "string", enum: desktopOperations },
  app: str,
  window_id: str,
  target: str,
  value: str,
};
