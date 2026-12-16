import { registerPackedBytes } from "./packed-bytes.ts";
import { registerStoredImages } from "./stored-images.ts";
import { messageExcerpt } from "../sqlite-client/message-excerpt.ts";
import { applyRawRefs, restoreEventRaw } from "./transcript-raw.ts";
import { createHash, randomUUID } from "node:crypto";
import type { Database } from "bun:sqlite";
import { registerSqliteReplication } from "./behavior/replication.ts";
import { registerThreadFunctions } from "./behavior/thread-functions.ts";
import {
  canonicalUuid,
  jsonEqual,
  jsonHas,
  pgJsonbText,
  prSummaryHash,
  replicationJsonPreview,
  remapSecretRefs,
  threadListSettings,
  validArray,
  validStringArray,
  workerProfileNames,
} from "./json.ts";

const registered = new WeakSet<Database>();
const deterministic = { deterministic: true, safeIntegers: false };
const patterns = new Map<string, RegExp>();

function regexp(pattern: string, value: string | null) {
  if (value === null) return null;
  const regex = patterns.get(pattern) ?? new RegExp(pattern);

  if (patterns.size < 100) patterns.set(pattern, regex);

  return regex.test(value);
}

function utcTimestamp(text: string, precision: number) {
  if (text === "-infinity" || text === "infinity") return true;

  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(text)) return false;

  if (text.startsWith("0000-")) return false;
  const millisecond = text.slice(0, 23) + "Z";
  const parsed = Date.parse(millisecond);

  return (
    Number.isFinite(parsed) &&
    new Date(parsed).toISOString() === millisecond &&
    (precision !== 3 || text.endsWith("000Z"))
  );
}

/** Binary string order equals PostgreSQL numeric order, including negative values and arbitrarily long fractions. */
function slackTimeKey(text: string | null) {
  if (text === null) return null;

  if (text === "-Infinity") return "0";

  if (text === "Infinity") return "4";

  if (text === "NaN") return "5";
  const [whole = "", fraction = ""] = text.replace(/^-/, "").split(".");
  const integer = whole.replace(/^0+/, "");
  const tail = fraction.replace(/0+$/, "");

  if (!integer && !tail) return "2";
  // A fixed-width length prefix fits the full PostgreSQL numeric range (131072 integer digits).
  const magnitude = String(integer.length).padStart(6, "0") + integer + tail;

  if (!text.startsWith("-")) return "3" + magnitude;

  return "1" + magnitude.replace(/\d/g, (digit) => String(9 - Number(digit))) + ":";
}

function threadCreationOrder(at: string, id: string) {
  const milliseconds = Date.parse(at);

  if (!Number.isFinite(milliseconds)) throw new Error("Invalid thread timestamp");

  const time = BigInt.asUintN(64, 281474976710655n - BigInt(milliseconds))
    .toString(16)
    .padStart(12, "0")
    .slice(0, 12);

  const reverseId = id
    .replaceAll("-", "")
    .replace(/[0-9a-f]/g, (digit) => (15 - Number.parseInt(digit, 16)).toString(16));

  return "a0V" + time + reverseId + "V";
}

function threadOrderInteger(key: string) {
  const head = key.charCodeAt(0);
  const size = head >= 97 ? head - 97 + 2 : 90 - head + 2;

  if (!/^[A-Za-z][0-9A-Za-z]+$/.test(key) || key.length < size || (key.length > size && key.endsWith("0"))) return null;

  return key.slice(0, size);
}

export function registerSqliteSchemaFunctions(db: Database, currentSetting?: (name: string) => string | null) {
  if (currentSetting || !registered.has(db))
    db.function("canopy_current_setting", currentSetting ?? ((_name: string) => null));

  if (registered.has(db)) return;
  db.function("canopy_random_uuid", () => randomUUID());
  db.function("canopy_slack_time_key", deterministic, slackTimeKey);
  db.function("canopy_uuid", deterministic, (id: string) => canonicalUuid.test(id));
  db.function("canopy_timestamp", deterministic, utcTimestamp);
  db.function("canopy_timestamp_add", deterministic, (at: string | null, milliseconds: number | null) => {
    if (at === null || milliseconds === null) return null;

    if (at === "-infinity" || at === "infinity") return at;

    return new Date(Date.parse(at) + milliseconds).toISOString().slice(0, 23) + at.slice(23);
  });
  db.function("canopy_numeric", deterministic, (value: string) => /^(?:-?\d+(?:\.\d+)?|NaN|-?Infinity)$/.test(value));
  db.function("canopy_sha256", deterministic, (value: string | Uint8Array | null) =>
    value === null ? null : createHash("sha256").update(value).digest("hex"),
  );
  db.function("canopy_lower", deterministic, (text: string | null) => text?.toLowerCase() ?? null);
  db.function("canopy_message_excerpt", deterministic, (value: string | null, phrase: string) => {
    const excerpt = messageExcerpt(value, phrase);

    return excerpt ? JSON.stringify(excerpt) : null;
  });
  db.function("canopy_utf16_length", deterministic, (text: string | null) => text?.length ?? null);
  db.function("regexp", deterministic, regexp);
  db.function("canopy_valid_array", deterministic, validArray);
  db.function("canopy_string_array", deterministic, validStringArray);
  db.function("canopy_array_cardinality", deterministic, (text: string) => {
    const array: (string | null)[] = JSON.parse(text);

    return array.flat(Infinity).length;
  });
  db.function("canopy_array_subset", deterministic, (text: string, allowed: string) => {
    const array: (string | null)[] = JSON.parse(text);
    const members: (string | null)[] = JSON.parse(allowed);
    const permitted = new Set(members.flat(Infinity));

    return array.flat(Infinity).every((item) => item !== null && permitted.has(item));
  });
  db.function("md5", deterministic, (text: string | null) =>
    text === null ? null : createHash("md5").update(text).digest("hex"),
  );
  db.function("canopy_thread_list_settings", deterministic, threadListSettings);
  db.function("canopy_worker_profile_names", deterministic, workerProfileNames);
  db.function("canopy_apply_raw_refs", deterministic, applyRawRefs);
  db.function("thread_event_raw", deterministic, restoreEventRaw);
  db.function("canopy_json_equal", deterministic, jsonEqual);
  db.function("canopy_json_has", deterministic, jsonHas);
  db.function("config_content_hash", deterministic, (text: string | null) =>
    text === null ? null : createHash("sha256").update(pgJsonbText(text)).digest("hex"),
  );
  db.function("canopy_pg_jsonb_text", deterministic, pgJsonbText);
  db.function("canopy_replication_json_preview", deterministic, replicationJsonPreview);
  db.function("canopy_remap_secret_refs", deterministic, remapSecretRefs);
  db.function("canopy_pr_summary_hash", { ...deterministic, safeIntegers: true }, prSummaryHash);
  db.function("thread_creation_order", deterministic, threadCreationOrder);
  db.function("thread_order_integer", deterministic, threadOrderInteger);
  registerThreadFunctions(db, threadOrderInteger);
  registerPackedBytes(db);
  registerStoredImages(db);
  registerSqliteReplication(db);
  registered.add(db);
}
