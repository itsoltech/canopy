import type { ManagedAccess, PoolDriver, PoolTemplate } from "../../driver.ts";
import type { PoolStore } from "../../store.ts";
import { cloudDriver } from "../cloud/driver.ts";
import { ec2 } from "../cloud/ec2.ts";
import { hetzner } from "../cloud/hetzner.ts";
import { daytona } from "./daytona.ts";
import { e2b } from "./e2b.ts";
import { kubernetes } from "./kubernetes.ts";
import { proxmox } from "./proxmox.ts";

export function builtinDriver(store: PoolStore, template: PoolTemplate, access: ManagedAccess): PoolDriver {
  if (template.command || !access.builtin) throw new Error("Expected a built-in pool.");

  switch (access.infrastructure) {
    case "ec2":
      return cloudDriver(store, { template, access }, ec2);
    case "hetzner":
      return cloudDriver(store, { template, access }, hetzner);
    case "daytona":
      return daytona(template, access);
    case "e2b":
      return e2b(template, access);
    case "kubernetes":
      return kubernetes(template, access);
    case "proxmox":
      return proxmox(template, access);
    default:
      throw new Error("Unknown pool infrastructure.");
  }
}
