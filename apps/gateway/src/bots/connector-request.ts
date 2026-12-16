import type { ModelToolCall } from "./types.ts";
import type { JsonObject } from "@canopy/domain";
import { Predicate, Schema } from "effect";
import { CONNECTOR_TYPES, connectorType, connectorUrl } from "../connectors/catalog.ts";
import { Invalid } from "../store/errors.ts";
import { requiredString } from "./json.ts";
import { object, str, validate } from "./tools/shared.ts";

export interface ConnectorPlan {
  connectorType: string;
  name: string;
  url: string;
  transport: string;
  auth: string;
}

export const connectorParameters = object(
  {
    connector_type: { type: "string", enum: CONNECTOR_TYPES.map((t) => t.id) },
    name: { ...str, description: "Short, non-secret account label." },
    url: { ...str, description: "Remote endpoint only for types without a preset URL. Never include credentials." },
    transport: { type: "string", enum: ["http", "sse"] },
    auth: {
      type: "string",
      enum: ["auto", "oauth", "headers"],
      description:
        "For custom MCP, auto checks anonymous access. For sign-in use oauth, for tokens or headers use headers.",
    },
  },
  ["connector_type", "name"],
);

export function connectorPlan(args: JsonObject): ConnectorPlan {
  validate(connectorParameters, args);
  const type = connectorType(requiredString(args, "connector_type"));
  const name = requiredString(args, "name", 80).normalize("NFC");

  if (!type || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(name))
    throw new Invalid("Choose a connector type and a one-line account name.");

  const auth =
    args["auth"] === undefined ? (type.id === "custom" ? "auto" : type.authKinds[0]!) : requiredString(args, "auth");

  if (!(type.id === "custom" && auth === "auto") && !type.authKinds.includes(auth))
    throw new Invalid("Choose an authentication method from list_connectors.");

  if (type.url && args["url"] !== undefined)
    throw new Invalid("Omit url for this connector. Canopy uses the provider endpoint.");
  const raw = type.url || requiredString(args, "url", 2048);
  let url: string;

  try {
    url = connectorUrl(raw);
  } catch {
    throw new Invalid(
      "Use an HTTPS endpoint without credentials, query or fragment. HTTP is only available on loopback.",
    );
  }

  if (raw !== url && raw + "/" !== url)
    throw new Invalid("Use the canonical endpoint URL without credentials or escapes.");

  return {
    connectorType: type.id,
    name,
    url,
    auth,
    transport: args["transport"] === "sse" ? "sse" : "http",
  };
}

/** Full access covers provider presets and exact endpoints supplied by the owner in this turn. */
export function needsEndpointApproval(input: string, args: JsonObject) {
  const url = args["url"];

  return Predicate.isString(url) && !input.split(/[\s<>"'`]+/u).includes(url);
}

const toolArguments = Schema.decodeUnknownSync(Schema.JsonObject);

/** Invalid connector arguments (including unexpected credentials) must not enter the model checkpoint. */
export function checkpointArguments({ name, arguments: input }: ModelToolCall) {
  const args = toolArguments(input);

  if (name !== "add_connector") return args;

  try {
    connectorPlan(args);

    return args;
  } catch {
    return {};
  }
}
