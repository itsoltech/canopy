import type { computerLink, ui } from "@canopy/contracts";
import type { LogRegistration } from "@canopy/logs";
import type { Effect, ManagedRuntime } from "effect";
import type { LinkedComputers } from "../computers/runtime.ts";
import type { ComputerStore } from "../computers/store.ts";
import type { StoreDatabase } from "../store/transaction.ts";
import type { WorkerConnection } from "../worker-link/connection.ts";
import type { GatewayStorageOptions } from "./storage.ts";

/** Diagnostics queries use the SQL client, including inside the current owner action. */
export type DiagnosticsServices = StoreDatabase;

export type DiagnosticsDatabaseRuntime = ManagedRuntime.ManagedRuntime<DiagnosticsServices, unknown>;

export interface DiagnosticsOptions {
  /** Benchmark switch for the collector; log collection has its own switch. */
  readonly diagnosticsEnabled?: boolean | undefined;
  /** Benchmark switches for successive measurement stages. */
  readonly gatewayDiagnosticsEnabled?: boolean | undefined;
  readonly workerDiagnosticsEnabled?: boolean | undefined;
  readonly clientDiagnosticsEnabled?: boolean | undefined;
  readonly logsDiagnosticsEnabled?: boolean | undefined;
  readonly diagnosticsLogDirectory?: string | undefined;
  readonly diagnosticsStorage?: GatewayStorageOptions | undefined;
  readonly logSources?: readonly LogRegistration[] | undefined;
}

interface DiagnosticsComputers extends Pick<
  LinkedComputers,
  "hello" | "canCall" | "capabilities" | "remote" | "subscribe" | "diagnosticsWatches"
> {
  readonly store: Pick<ComputerStore, "owner" | "peer" | "computer" | "computers" | "query" | "dialectQuery" | "run">;
}

/** Gateway-owned resources are read at use time, including links attached after startup. */
export interface DiagnosticsHost extends DiagnosticsOptions {
  readonly runtime: DiagnosticsDatabaseRuntime;
  readonly userId: string;
  readonly computers: DiagnosticsComputers | undefined;
  readonly connections: Pick<ReadonlyMap<string, WorkerConnection>, "get" | "values" | "has">;
  run<A, E>(effect: Effect.Effect<A, E, DiagnosticsServices>): Promise<A>;
  transaction<A>(perform: () => Promise<A>): Promise<A>;
  backgroundFailure(operation: string): (cause: unknown) => void;
  trackDevice(id: string, controller: AbortController): () => void;
  hubSnapshot(): {
    threads: number;
    overview: number;
    items: number;
    peakItems: number;
    bytes: number;
    peakBytes: number;
  };
  invalidateGrant(
    destination: string,
    value: Pick<computerLink.DiagnosticsInvalidated, "targetNodeId" | "homeNodeId" | "permission">,
  ): void;
  uploadAttachment(name: string, data: Uint8Array): Promise<ui.Attachment>;
  createThread(input: ui.CreateThreadRequest): Promise<ui.Thread>;
}
