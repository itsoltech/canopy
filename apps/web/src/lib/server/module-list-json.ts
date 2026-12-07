import { toJson, type Message } from "@bufbuild/protobuf";
import { TimestampSchema, type Timestamp } from "@bufbuild/protobuf/wkt";

export function messageFields<T extends Message>(message: T) {
  const { $typeName: _type, $unknown: _unknown, ...fields } = message;

  return fields;
}

export const timestampJson = (timestamp: Timestamp) => toJson(TimestampSchema, timestamp);
