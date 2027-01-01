import { CANOPY_VERSION } from "@canopy/domain/release/version";
import { workerOnline } from "./desktop-status.ts";

/** Worker commands that finish before enrollment, configuration and link startup. */
export async function runWorkerUtility(args: readonly string[]): Promise<number | undefined> {
  if (args[0] === "pool-network" || args[0] === "pool-network-relay") {
    if (args.length !== 1 || process.platform !== "linux" || process.stdin.isTTY) return 64;

    const { runPoolNetwork } = await import("./pool-network.ts");

    return runPoolNetwork(args[0] === "pool-network-relay");
  }

  if (args[0] === "creative-preview") {
    const { runCreativePreview } = await import("./creative/cli.ts");

    return runCreativePreview(args.slice(1));
  }

  if (args.includes("--version")) {
    console.info(CANOPY_VERSION);

    return 0;
  }

  if (args[0] === "scratch") {
    const { reviewScratch } = await import("./runtime/scratch-storage.ts");

    return reviewScratch(args.slice(1));
  }

  if (args[0] === "acp-mcp-stdio") {
    const { runAcpMcpRelay } = await import("./agent-tools-mcp/stdio-relay.ts");

    return runAcpMcpRelay();
  }

  // CI exercises native image export on each supported OS and architecture.
  if (args[0] === "self-check") {
    const { imageExportSelfCheck } = await import("./images/self-check.ts");
    const failure = await imageExportSelfCheck();

    if (failure) console.error(failure);

    return failure ? 1 : 0;
  }

  // Docker HEALTHCHECK reads the status from the running worker's link.
  if (args[0] === "healthcheck") return workerOnline(Bun.env) ? 0 : 1;

  return undefined;
}
