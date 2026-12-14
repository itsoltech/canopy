export type ManagedAccess = {
  infrastructure: string;
  settings: Record<string, string>;
  credentials: Record<string, string>;
};

export type PoolNetwork = { gatewayUrl: string; fingerprint: string; key: string };

export interface PoolDriver {
  withSignal?(signal: AbortSignal): PoolDriver;
  probe?(): Promise<string>;
  reservation?: {
    initial: string;
    pending(resource: string): boolean;
    reserve(id: string): Promise<string>;
  };
  cleanupPreparation?(id: string): Promise<void>;
  create(id: string, reservation?: string): Promise<string>;
  enroll(resource: string, token: string, network?: PoolNetwork): Promise<void>;
  setup?(resource: string): Promise<void>;
  start(resource: string, network?: PoolNetwork): Promise<void>;
  stop(resource: string): Promise<void>;
  destroy(resource: string): Promise<void>;
  inspect(resource: string): Promise<"running" | "stopped" | "missing" | "pending">;
}

export type PoolTemplate = {
  id: string;
  name: string;
  driver: string;
  image: string;
  gatewayUrl: string;
  fingerprint: string;
  cpus: number;
  memoryMb: number;
  size: string;
  ttlMinutes: number;
  profileId: string;
  provider: string;
  hourlyUsd: number;
  command: string;
  generation?: string;
  projectIds: string[];
  allowAutomation?: boolean;
  runSetup?: boolean;
  tailscale?: true;
};
