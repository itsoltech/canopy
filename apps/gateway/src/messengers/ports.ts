import type { ManagedRuntime } from "effect";
import type { BotRow, BotSteerDelivery } from "../bots/types.ts";
import type { GenerationTarget } from "../memory/reflection-generation.ts";
import type { StoreDatabase } from "../store/transaction.ts";
import type { DiscordInvitation } from "./discord-invitation.ts";
import type { DiscordPresence } from "./discord-presence.ts";
import type { MessengerTransport } from "./provider.ts";
import type { MessengerStore } from "./store.ts";

export type MessengerServices = MessengerStore | StoreDatabase;

export type MessengerDatabaseRuntime = ManagedRuntime.ManagedRuntime<MessengerServices, unknown>;

export interface MessengerHost {
  readonly userId: string;
  readonly instanceId: string;
  readonly runtime: MessengerDatabaseRuntime;
  readonly transport?: MessengerTransport | undefined;
  readonly log?: ((message: string) => void) | undefined;
  joinDiscord?(accountId: string, presence: DiscordPresence, input: DiscordInvitation): Promise<string>;
  now(): Date;
  readAttachment(sha256: string): Promise<Uint8Array>;
  /** Steer the bot turn's running harness job; false when the turn has no live job. */
  deliverBotSteer(input: Omit<BotSteerDelivery, "workerId">): Promise<boolean>;
  wakeBots(): Promise<void>;
  draining(): boolean;
  /** The worker and model that generate text for a bot's stored configuration. */
  generationTarget(configuration: BotRow["configuration"]): Promise<GenerationTarget | undefined>;
  /** Check the original worker link again under the channel and worker locks. */
  canGenerate(target: GenerationTarget): boolean;
}
