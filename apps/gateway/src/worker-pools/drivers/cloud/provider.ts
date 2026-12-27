import type { ManagedAccess, PoolTemplate } from "../../driver.ts";

export type CloudJob = {
  id: string;
  nonce: string;
  server?: string;
  scope?: string;
};

export type CloudLaunch = {
  userData: string;
  publicKey: string;
  sourceIp: string;
};

export type CloudMachine = {
  server: string;
  state: "pending" | "running" | "stopped";
  address?: string;
};

export interface CloudProvider {
  scope?(): Promise<string>;
  probe(): Promise<void>;
  create(job: CloudJob, launch: CloudLaunch): Promise<string>;
  inspect(job: CloudJob): Promise<CloudMachine | undefined>;
  allow(job: CloudJob, sourceIp: string): Promise<void>;
  stop(job: CloudJob): Promise<void>;
  start(job: CloudJob): Promise<void>;
  destroy(job: CloudJob): Promise<void>;
}

export type CloudOptions = { template: PoolTemplate; access: ManagedAccess; signal?: AbortSignal };
