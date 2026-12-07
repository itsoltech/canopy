import { toJson, type Message } from "@bufbuild/protobuf";
import { TimestampSchema, type Timestamp } from "@bufbuild/protobuf/wkt";
import type { moduleLists } from "@canopy/contracts";
import { diagnosticActionUrl } from "#lib/features/tracked/action-url.ts";

export function messageFields<T extends Message>(message: T) {
  const { $typeName: _type, $unknown: _unknown, ...fields } = message;

  return fields;
}

export const timestampJson = (timestamp: Timestamp) => String(toJson(TimestampSchema, timestamp));

/** A source's state for the browser. An action address, also a linked computer's, must be the canonical GitHub page. */
export function sourceStateJson(message: moduleLists.ModuleSourceState) {
  const { diagnostics, retryAt, cachedAt, verifiedAt, ...fields } = messageFields(message);

  return {
    ...fields,
    diagnostics: diagnostics.map((diagnostic) => {
      const { retryAt, ...data } = messageFields(diagnostic);

      return {
        ...data,
        actionUrl: diagnosticActionUrl(data.actionUrl, data.action),
        ...(retryAt && { retryAt: timestampJson(retryAt) }),
      };
    }),
    cachedAt: cachedAt ? timestampJson(cachedAt) : null,
    ...(retryAt && { retryAt: timestampJson(retryAt) }),
    ...(verifiedAt && { verifiedAt: timestampJson(verifiedAt) }),
  };
}
