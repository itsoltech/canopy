import type { bots } from "@canopy/contracts";
import type { ManagedRuntime } from "effect";
import type { BotStore } from "../bots/store.ts";
import type { BotSteerDelivery } from "../bots/types.ts";
import type { GenerationTarget } from "../memory/reflection-generation.ts";
import type { StoreDatabase } from "../store/transaction.ts";
import type { MessengerTransport } from "./provider.ts";
import type { MessengerStore } from "./store.ts";

export type MessengerServices = MessengerStore | BotStore | StoreDatabase;

export type MessengerDatabaseRuntime = ManagedRuntime.ManagedRuntime<MessengerServices, unknown>;

export interface MessengerHost {
  readonly userId: string;
  readonly instanceId: string;
  readonly runtime: MessengerDatabaseRuntime;
  readonly transport?: MessengerTransport | undefined;
  readonly log?: ((message: string) => void) | undefined;
  now(): Date;
  readAttachment(sha256: string): Promise<Uint8Array>;
  deliverBotSteer(input: BotSteerDelivery): Promise<boolean>;
  wakeBots(): Promise<void>;
  draining(): boolean;
  generationTarget(
    config: Pick<bots.BotConfiguration, "provider" | "providerInstance" | "model" | "workerId">,
  ): Promise<GenerationTarget | undefined>;
  /** Check the original worker link again under the channel and worker locks. */
  canGenerate(target: GenerationTarget): boolean;
}
