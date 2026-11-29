import { attachmentPath } from "@canopy/domain";
import { validateRemoteDeviceCall } from "@canopy/domain/remote-device-tools";
import { isJsonObject, parseJson, str, type JsonValue } from "@canopy/domain/json";
import { DeviceRefusal } from "../remote-devices/errors.ts";
import { artifactCommand, authorize, copyArtifact, endpoint, type ArtifactContext } from "./io.ts";

type Execute = (args: Record<string, JsonValue>) => Promise<string>;

const fileCommands = new Set(["install", "reinstall", "record", "screenshot"]);

function success(json: string) {
  const result = parseJson(json);

  if (!isJsonObject(result) || !Array.isArray(result["content"]))
    throw new DeviceRefusal("The device did not confirm this operation. Check the device before repeating it.");

  return !result["isError"];
}

function captureResult(data: Record<string, JsonValue>) {
  return JSON.stringify({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });
}

/** Only the originating worker sees an agent's source pathname. The executor receives a call-bound token. */
export async function withDeviceArtifacts(ctx: ArtifactContext, execute: Execute): Promise<string> {
  const { name, args } = ctx;

  if (name === "batch") validateRemoteDeviceCall(name, args);

  if (!fileCommands.has(name)) {
    await authorize(ctx);

    return execute(args);
  }

  const source = endpoint(ctx.source);
  const target = endpoint(ctx.target);
  let keepRecording = false;

  try {
    if (name === "install" || name === "reinstall") {
      const path = str(args["appPath"]);

      if (!path || path.length > 4096) throw new DeviceRefusal("Choose a build in this thread.");
      const { manifest } = await artifactCommand(ctx, source, { case: "exportSource", value: path });
      await copyArtifact(ctx, source, target, manifest, false);
      await authorize(ctx);

      return await execute({ ...args, appPath: "canopy-artifact:" + target.token });
    }

    if (args["path"] !== undefined)
      throw new DeviceRefusal("Omit the output path. The Device capture is saved in this thread's attachments.");
    const format = name === "screenshot" ? "png" : "mp4";
    const stop = name === "record" && args["action"] === "stop";

    if (name === "record" && !stop && args["action"] !== "start")
      throw new DeviceRefusal("Choose start or stop for the recording.");
    await artifactCommand(
      ctx,
      target,
      stop ? { case: "claimRecording", value: true } : { case: "allocateOutput", value: format },
    );
    await authorize(ctx);
    const native = await execute(stop ? args : { ...args, path: "canopy-artifact:" + target.token });

    if (!success(native)) return native;

    if (name === "record" && !stop) {
      await authorize(ctx);
      keepRecording = true;

      return captureResult({ recording: "started" });
    }

    const { manifest } = await artifactCommand(ctx, target, { case: "exportOutput", value: true });

    if (!manifest || manifest.format !== format)
      throw new DeviceRefusal("The device returned an unexpected capture format.");
    const { sourcePath } = await copyArtifact(ctx, target, source, manifest, true);
    const { attachmentsRoot, host } = ctx.source.hello;
    const local = (file: string) => attachmentPath(attachmentsRoot, host?.os ?? "", ctx.threadId, source.token, file);

    if (!attachmentsRoot || sourcePath !== local("capture." + format))
      throw new DeviceRefusal("The worker did not confirm the capture in this thread's attachments.");
    const artifacts = manifest.entries.map((e) => ({ path: local(e.path), fileName: e.path }));

    return captureResult({ path: sourcePath, outPath: sourcePath, artifacts, ...(stop && { recording: "stopped" }) });
  } finally {
    const release = (end: typeof source) => artifactCommand(ctx, end, { case: "release", value: true });
    await Promise.allSettled([release(source), ...(!keepRecording ? [release(target)] : [])]);
  }
}
