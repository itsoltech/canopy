import type { AcpConnection } from "./connection.ts";
import { AcpError } from "./event-stream.ts";
import type { AcpOptions, InitializeResult, WireObject, WireValue } from "./types.ts";
import { isWireObject, list, object, string } from "./wire.ts";

const clientInfo = { name: "canopy", version: "1" };

function supportsSteeringMeta(container: WireValue | undefined): boolean {
  if (!isWireObject(container)) return false;
  const meta = container["_meta"];

  if (!isWireObject(meta)) return false;
  const steering = meta["steering"];

  return isWireObject(steering) && steering["supported"] === true;
}

function normalizeV2(result: WireObject): InitializeResult {
  const info = object(result["info"], "initialize.info");
  const capabilities = result["capabilities"];
  const session = isWireObject(capabilities) ? capabilities["session"] : undefined;
  const prompt = isWireObject(session) ? session["prompt"] : undefined;
  const mcp = isWireObject(session) ? session["mcp"] : undefined;
  const methods = result["authMethods"];

  return {
    ...result,
    protocolVersion: 2,
    agentInfo: { ...info, name: string(info["name"], "info.name"), version: string(info["version"], "info.version") },
    agentCapabilities: {
      loadSession: isWireObject(session),
      ...(isWireObject(session) && { sessionCapabilities: { resume: {} } }),
      promptCapabilities: {
        image: isWireObject(prompt) && isWireObject(prompt["image"]),
        audio: isWireObject(prompt) && isWireObject(prompt["audio"]),
        embeddedContext: isWireObject(prompt) && isWireObject(prompt["embeddedContext"]),
      },
      mcpCapabilities: {
        stdio: isWireObject(mcp) && isWireObject(mcp["stdio"]),
        http: isWireObject(mcp) && isWireObject(mcp["http"]),
      },
      steering: true,
    },
    ...(methods != null && {
      authMethods: list(methods, "authMethods").map((row) => {
        const method = object(row, "authMethod");

        return {
          ...method,
          id: string(method["methodId"], "authMethod.methodId"),
          name: string(method["name"], "authMethod.name"),
          type: string(method["type"], "authMethod.type"),
        };
      }),
    }),
  };
}

export async function negotiate(connection: AcpConnection, options: AcpOptions): Promise<InitializeResult> {
  const callbacks = options.callbacks;

  const legacy = {
    protocolVersion: 1,
    clientInfo,
    clientCapabilities: {
      fs: { readTextFile: !!callbacks?.readTextFile, writeTextFile: !!callbacks?.writeTextFile },
      terminal: !!callbacks?.terminal,
    },
  };

  // Include both sets of client fields so a peer selecting v1 can use its negotiated client callbacks immediately.
  const offer = options.preferV2 ? { ...legacy, protocolVersion: 2, info: clientInfo, capabilities: {} } : legacy;
  let reply;

  try {
    reply = await connection.request("initialize", offer);
  } catch (cause) {
    // Strict v1 implementations can reject the v2 offer before selecting their version.
    if (
      !options.preferV2 ||
      !(cause instanceof AcpError) ||
      !(cause.code === -32602 || (cause.code === -32022 && (cause.supportedVersions?.includes(1) ?? true)))
    )
      throw cause;
    reply = await connection.request("initialize", legacy);

    return normalize(reply, false);
  }

  return normalize(reply, !!options.preferV2);
}

function normalize(reply: WireValue | undefined, offeredV2: boolean): InitializeResult {
  const result = object(reply, "initialize result");
  const version = result["protocolVersion"];

  if (version === 2 && result["info"] !== undefined && offeredV2) return normalizeV2(result);

  // Some shipped v1 CLIs echo 2 while speaking v1 (agentInfo/agentCapabilities).
  const legacyShape =
    result["info"] === undefined && (isWireObject(result["agentInfo"]) || isWireObject(result["agentCapabilities"]));

  if (version !== 1 && !(version === 2 && legacyShape)) throw new AcpError("Unsupported ACP version");

  const capabilities = isWireObject(result["agentCapabilities"]) ? result["agentCapabilities"] : undefined;
  const steering = supportsSteeringMeta(result) || supportsSteeringMeta(capabilities);

  // SAFETY: Version 1 selects the v1 result; keep optional provider-specific fields, including _meta, intact.
  return {
    ...result,
    protocolVersion: 1,
    ...(steering && { agentCapabilities: { ...capabilities, steering: true } }),
  } as InitializeResult;
}
