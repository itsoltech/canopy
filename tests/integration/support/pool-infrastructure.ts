import { isMessage } from "@bufbuild/protobuf";
import { WorkerEnrollmentService, WorkspaceCopyOperationSchema } from "@canopy/contracts";
import { WORKSPACE_COPY_CAPABILITY } from "@canopy/domain/release/protocol";
import { createClient } from "@connectrpc/connect";
import { createGrpcTransport } from "@connectrpc/connect-node";
import { join } from "node:path";
import type { PoolDriver } from "../../../apps/gateway/src/worker-pools/driver.ts";
import { WorkspaceCopies } from "../../../apps/worker/src/workspace-copy/index.ts";
import type { ScriptedTestGateway, ScriptedWorker } from "./gateway.ts";

export function poolInfrastructure(gw: ScriptedTestGateway, mount: string, capabilities: readonly string[] = []) {
  const client = createClient(WorkerEnrollmentService, createGrpcTransport({ baseUrl: gw.grpcUrl }));
  const copies = new WorkspaceCopies(mount);
  const created: string[] = [];
  const workers = new Map<string, ScriptedWorker>();

  const driver: PoolDriver = {
    async create(id) {
      created.push(id);

      return id;
    },
    async enroll(_, enrollmentToken) {
      const { workerId, workerCredential } = await client.enroll({
        enrollmentToken,
        host: { hostname: "build", os: "linux", arch: "x64" },
      });

      const worker = await gw.connect(workerId, workerCredential, "linux", {
        hello: { capabilities: [WORKSPACE_COPY_CAPABILITY, ...capabilities] },
      });

      workers.set(workerId, worker);
      // The scripted worker uses the real checkout implementation with its own local mount.
      worker.handlers.set("workspaceCopy", async (operation, reply) => {
        if (!isMessage(operation, WorkspaceCopyOperationSchema)) throw new Error("Expected workspace copy");

        if (operation.action.case === "prepare") operation.action.value.parentPath = mount;
        reply(true, { workspaceCopy: await copies.execute(operation) });
      });
    },
    async start() {},
    async stop() {},
    async destroy() {},
    async inspect() {
      return "running";
    },
  };

  return { driver, created, workers, path: join(mount, "project"), copies };
}
