import { toBinary } from "@bufbuild/protobuf";
import {
  GatewayMessageSchema,
  WorkerMessageSchema,
  type GatewayMessage,
  type WorkerMessage,
} from "./gen/canopy/worker/v1/worker_link_pb.ts";

export function workerFrameBytes(message: WorkerMessage) {
  return toBinary(WorkerMessageSchema, message).byteLength;
}

export function gatewayFrameBytes(message: GatewayMessage) {
  return toBinary(GatewayMessageSchema, message).byteLength;
}
