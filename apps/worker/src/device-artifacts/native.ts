import type { JsonValue } from "@bufbuild/protobuf";
import { str } from "@canopy/domain/json";
import { z } from "zod";
import type { GatewayLink } from "../gateway-link/index.ts";
import type { HostContext } from "../runtime/host-context.ts";
import { refused } from "./manifest.ts";
import { existingStore, sameCall, type NativeScope } from "./store.ts";

const fileCommands = new Set(["install", "reinstall", "screenshot", "record"]);
const handlePrefix = "canopy-artifact:";
const result = z.object({ isError: z.boolean().optional(), content: z.array(z.json()) });

export function resolveDeviceArtifactArgs(
  ctx: HostContext,
  link: GatewayLink,
  scope: NativeScope,
  name: string,
  args: Record<string, JsonValue>,
): Record<string, JsonValue> {
  if (!fileCommands.has(name)) return args;
  const store = existingStore(ctx, link);
  const app = name === "install" || name === "reinstall";
  const field = app ? "appPath" : "path";
  const capture = name === "record" ? "mp4" : "png";
  const stop = name === "record" && args["action"] === "stop";
  const ref = args[field];

  const s = stop
    ? store?.recording(scope)
    : str(ref).startsWith(handlePrefix)
      ? store?.sessions.get(str(ref).slice(handlePrefix.length))
      : undefined;

  if (
    !s ||
    !store ||
    !sameCall(s.scope, scope) ||
    !s.nativePath ||
    s.used ||
    (app ? s.role !== "input" : s.role !== "capture" || s.format !== capture) ||
    (name === "record" && (s.stopping !== stop || (stop ? ref !== undefined : args["action"] !== "start")))
  )
    throw refused("Use the file prepared for this Device call.");
  store.check(s);
  store.touch(s);
  s.used = true;

  return stop ? args : { ...args, [field]: s.nativePath };
}

/** Native recording output contains daemon state directories, temp paths and JSON text with escaped paths.
 * Return the managed operation's status. The gateway builds capture details from files A actually published.
 */
export function redactDeviceArtifactResult(
  ctx: HostContext,
  link: GatewayLink,
  scope: NativeScope & { name: string },
  json: string,
): string {
  const store = existingStore(ctx, link);
  const artifact = store && [...store.sessions.values()].find((s) => s.used && sameCall(s.scope, scope));

  if (!fileCommands.has(scope.name)) return json;

  if (!artifact || !store) throw refused();
  store.check(artifact);
  const { isError } = result.parse(JSON.parse(json));

  artifact.completed = !isError;

  if (artifact.format === "mp4" && !artifact.stopping && !isError) {
    // Recording spans two distinct calls. Its cancellation follows the native reservation until stop claims it.
    artifact.started = true;
    clearTimeout(artifact.timer);
  }

  const text = isError
    ? artifact.role === "input"
      ? "The device could not install this build. Check the build platform, signing and device installation capability."
      : "The device could not complete the capture."
    : artifact.role === "input"
      ? "Installed the application."
      : "Capture accepted.";

  return JSON.stringify({ content: [{ type: "text", text }], ...(isError && { isError }) });
}
