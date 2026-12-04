/** Public imports for the API. Stores and linked-computer internals import the leaves they use. */
export { mapInstanceIds, type InstanceIds } from "./aliases.ts";

export type { SharedHost } from "./host.ts";

export { manageConfigNotice } from "./notices.ts";

export {
  computerRecord,
  foreignWorkerRecords,
  ownerInstanceIds,
  ownerProjectIds,
  ownerProxyIds,
  ownerWorkerRecordIds,
} from "./owner-ids.ts";

export type { ConfigRow } from "./persistence.ts";

export { mapProjectIds, type ProjectIds } from "./project-aliases.ts";

export { mapProxyIds } from "./proxy-aliases.ts";
