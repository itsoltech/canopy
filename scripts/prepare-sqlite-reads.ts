import { prepareReadExtension } from "../packages/db/src/sqlite-client/worker/resources.ts";

await prepareReadExtension(AbortSignal.timeout(60_000));
