import { Option, Schema } from "effect";
import type { ToolJsonSpec } from "./agent-bus/tool-specs.ts";
import {
  acquireOptions,
  deviceArtifactOperations,
  deviceControls,
  deviceSelectors,
  type DeviceOperation,
} from "./remote-device-arguments.ts";
import { isJsonArray, isJsonObject, str, type JsonValue } from "./json.ts";

const artifactTools = new Set(["install", "reinstall", "screenshot", "record"]);
export const REMOTE_DEVICE_TRANSFER_MS = 15 * 60_000;
export const REMOTE_DEVICE_RESULT_CONTEXT_BYTES = 4096;

export const REMOTE_DEVICE_NETWORK_HINT =
  "On a remote device, localhost refers to the app's device or simulator environment. To use a server on the thread's worker, point the app at a reachable address where the server is listening. If the server listens only on loopback, use an explicitly configured tunnel.";

export const remoteDeviceCallTimeoutMs = (name: string): number =>
  artifactTools.has(name) ? REMOTE_DEVICE_TRANSFER_MS : 5 * 60_000;

const batchSteps = new Map(
  deviceControls.filter((op) => op.batch).map((op) => [op.name.replaceAll("_", "-"), op.name]),
);

const unsupported =
  "Shared Device tools do not support arbitrary host files, scripts, cloud providers, starting development servers or launching URLs.";

const maxSteps = 32;

const managed: DeviceOperation[] = [
  {
    name: "devices",
    description: [
      "List available devices. Each entry includes worker (display name) and local (true on the worker running this thread). Pass a returned id to acquire_device to reserve that device.",
      REMOTE_DEVICE_NETWORK_HINT,
      unsupported,
    ].join(" "),
    fields: {},
    batch: false,
  },
  { name: "capabilities", description: "Check the capabilities of the selected device.", fields: {}, batch: false },
  {
    name: "doctor",
    description: "Check the selected device's availability and installation support.",
    fields: {},
    batch: false,
  },
  {
    name: "acquire_device",
    description:
      "Reserve a device for this thread. The result includes device.worker (display name) and device.local (true on the thread's worker). A remote reservation also returns executionContext.workerId. Call release_device when finished.",
    fields: acquireOptions,
    batch: false,
  },
  {
    name: "boot",
    description: "Reserve a device and allow Canopy to start a configured virtual device.",
    fields: acquireOptions,
    batch: false,
  },
  {
    name: "release_device",
    description: "Close the thread's device session and release its reservation.",
    fields: {},
    batch: false,
  },
  {
    name: "shutdown",
    description: "Release the reservation and shut down a virtual device that Canopy started.",
    fields: {},
    batch: false,
  },
  {
    name: "batch",
    description:
      "Run device controls in order on the current reservation. Each input accepts the corresponding tool's arguments. Run install, screenshot, record and reservation changes individually.",
    fields: {
      steps: Schema.Array(
        Schema.Struct({
          command: Schema.Literals([...batchSteps.keys()]),
          input: Schema.Record(Schema.String, Schema.Json),
        }),
      ).check(Schema.isMinLength(1), Schema.isMaxLength(maxSteps)),
      onError: Schema.optionalKey(Schema.Literal("stop")),
      maxSteps: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxSteps }))),
    },
    batch: false,
  },
];

function compileOperations(executor: boolean) {
  return new Map(
    [...managed, ...deviceControls, ...deviceArtifactOperations(executor)].map((operation) => {
      const schema = Schema.Struct({ ...deviceSelectors, ...operation.fields });

      return [
        operation.name,
        {
          description: operation.description,
          schema,
          decode: Schema.decodeUnknownOption(schema, { onExcessProperty: "error" }),
        },
      ];
    }),
  );
}

const sourceOperations = compileOperations(false);
const executorOperations = compileOperations(true);

/** Model input at A and the broker. B receives only artifact handles and binds its own native session and target IDs. */
export function validateRemoteDeviceCall(
  name: string,
  args: Record<string, JsonValue>,
  mode: "source" | "executor" = "source",
): void {
  const operations = mode === "source" ? sourceOperations : executorOperations;
  const operation = operations.get(name);

  if (!operation) throw new Error(`Unsupported shared device operation. ${unsupported}`);

  if (Option.isNone(operation.decode(args)))
    throw new Error(`Invalid arguments for shared device tool ${name}. Check its input schema.`);
  const ids = [args["device"], args["serial"], args["udid"]].filter((value) => value !== undefined);

  if (new Set(ids).size > 1) throw new Error("Choose one device selector");

  if (mode === "executor" && name === "record" && (args["action"] === "start") !== Object.hasOwn(args, "path"))
    throw new Error("Recording requires a managed output when it starts");

  if (name !== "batch") return;
  const steps = args["steps"];

  if (!isJsonArray(steps)) throw new Error("Expected device batch steps");

  for (const step of steps) validateStep(step);
}

function validateStep(step: JsonValue): void {
  if (!isJsonObject(step) || !isJsonObject(step["input"])) throw new Error("Invalid device batch step");
  const name = batchSteps.get(str(step["command"]));
  const input = step["input"];

  const operation = name && sourceOperations.get(name);

  if (!operation || Option.isNone(operation.decode(input)))
    throw new Error("Invalid arguments for shared device batch command");

  if (Object.keys(deviceSelectors).some((key) => Object.hasOwn(input, key)))
    throw new Error("Batch steps use the device selected for the batch");
}

let catalog: ToolJsonSpec[] | undefined;

/** Discovery on the originating worker needs neither a native executable nor an active device session. */
export function remoteDeviceToolSpecs(): readonly ToolJsonSpec[] {
  catalog ??= [...sourceOperations].map(([name, operation]) => {
    const document = Schema.toJsonSchemaDocument(operation.schema, { onExcessProperty: "error" });

    return {
      name,
      description: operation.description,
      inputSchema: {
        ...document.schema,
        ...(Object.keys(document.definitions).length && { $defs: document.definitions }),
      },
    };
  });

  return catalog;
}
