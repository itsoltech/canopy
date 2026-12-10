import type { GitPrContext, ui } from "@canopy/contracts";
import type { Effect, ManagedRuntime } from "effect";
import type { ConnectorStore } from "../connectors/store.ts";
import type { PrCheckWatchStore, TurnRow } from "../store/index.ts";
import type { StoreDatabase } from "../store/transaction.ts";
import type { GitHubStore } from "./store.ts";

/** Repositories used by GitHub account, credential and PR operations. */
export type GitHubServices = GitHubStore | ConnectorStore | StoreDatabase;

export type GitHubRuntime = ManagedRuntime.ManagedRuntime<GitHubServices, unknown>;

interface GitHubWorker {
  readGitPrContext(
    workerId: string,
    cwd: string,
    ancestry?: { expectedHead: string; ancestorOids: string[] },
  ): Promise<GitPrContext | undefined>;
}

export interface GitHubCheckoutHost extends GitHubWorker {
  threadCheckout(threadId: string): Promise<{ workerId: string; cwd: string }>;
}

export interface GitHubAttachmentHost {
  uploadAttachment(name: string, data: Uint8Array): Promise<ui.Attachment>;
}

export interface GitHubDetectionHost extends GitHubWorker {
  workerSupports(workerId: string, capability: string): boolean;
  scheduleDetectionRepair(threadId: string): void;
  reportDetectionFailure(cause: unknown): void;
  log(message: string): void;
}

export interface PrCheckWatchesHost {
  run<A, E>(effect: Effect.Effect<A, E, PrCheckWatchStore>): Promise<A>;
  /** Announce a queued note turn and start it when the thread is free. */
  queued(threadId: string, turn: TurnRow): Promise<void>;
  /** Recover a note turn committed before its dispatch. */
  pump(threadId: string): Promise<void>;
  /** A steer was stored: send it to the worker. */
  steered(steerId: string): Promise<void>;
  log(message: string): void;
  /** A watch started or ended: the thread's pull request list (its active watches) changed. */
  changed(threadId: string): Promise<void>;
}

export interface GitHubHost extends GitHubCheckoutHost, GitHubAttachmentHost, GitHubDetectionHost, PrCheckWatchesHost {
  publishThreads(ids: readonly string[]): Promise<void>;
  archiveMergedThread(threadId: string): Promise<void>;
}
