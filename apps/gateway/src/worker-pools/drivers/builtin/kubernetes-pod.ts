import { Schema } from "effect";
import { isDeepStrictEqual } from "node:util";
import type { PoolTemplate } from "../../driver.ts";
import { worker, workerConfig } from "../enrollment.ts";

export const enrolled = workerConfig + ".ready";
export const connected = "/run/canopy/network.ready";
export const claimSpec = { accessModes: ["ReadWriteOnce"], resources: { requests: { storage: "20Gi" } } };

export function podSpec(template: PoolTemplate, name: string) {
  const { image, ttlMinutes, memoryMb, cpus, tailscale } = template;

  if (!/^[a-z\d][a-z\d._:/-]*@sha256:[a-f\d]{64}$/.test(image))
    throw new Error("Pin the Kubernetes worker image by digest.");

  const container = {
    image,
    securityContext: { allowPrivilegeEscalation: false, capabilities: { drop: ["ALL"] } },
    resources: { limits: { cpu: String(cpus), memory: memoryMb + "Mi" } },
  };

  // Enrollment survives a stop on the PVC. Network readiness belongs to this Pod alone.
  const wait = (path: string) => `while ! test -f ${path}; do sleep 1; done; `;
  const boot = wait(enrolled) + (tailscale ? wait(connected) : "") + `exec ${worker} run --config ${workerConfig}`;

  const prepare = {
    ...container,
    name: "prepare",
    command: ["/bin/sh", "-ec", "umask 077; mkdir -p /state/home /state/workspace"],
    volumeMounts: [{ name: "state", mountPath: "/state" }],
  };

  const run = {
    ...container,
    name: "worker",
    workingDir: "/workspace",
    env: [{ name: "HOME", value: "/home/canopy" }],
    command: ["/bin/sh", "-ec", boot],
    volumeMounts: [
      { name: "state", subPath: "home", mountPath: "/home/canopy" },
      { name: "state", subPath: "workspace", mountPath: "/workspace" },
      ...(tailscale ? [{ name: "network", mountPath: "/run/canopy" }] : []),
    ],
  };

  return {
    automountServiceAccountToken: false,
    enableServiceLinks: false,
    restartPolicy: "Never",
    activeDeadlineSeconds: ttlMinutes * 60,
    securityContext: {
      runAsNonRoot: true,
      runAsUser: 10001,
      runAsGroup: 10001,
      fsGroup: 10001,
      seccompProfile: { type: "RuntimeDefault" },
    },
    volumes: [
      { name: "state", persistentVolumeClaim: { claimName: name } },
      ...(tailscale ? [{ name: "network", emptyDir: { medium: "Memory" } }] : []),
    ],
    initContainers: [prepare],
    containers: [run],
  };
}

const disabled = Schema.optionalKey(Schema.Literal(false));

const container = Schema.Struct({
  name: Schema.String,
  image: Schema.String,
  command: Schema.Array(Schema.String),
  volumeMounts: Schema.Array(Schema.JsonObject),
  env: Schema.optionalKey(Schema.Array(Schema.JsonObject)),
  envFrom: Schema.optionalKey(Schema.Tuple([])),
  args: Schema.optionalKey(Schema.Tuple([])),
  securityContext: Schema.Struct({
    runAsUser: Schema.optionalKey(Schema.Literal(10001)),
    runAsGroup: Schema.optionalKey(Schema.Literal(10001)),
    allowPrivilegeEscalation: Schema.Literal(false),
    privileged: disabled,
    capabilities: Schema.Struct({
      drop: Schema.Tuple([Schema.Literal("ALL")]),
      add: Schema.optionalKey(Schema.Tuple([])),
    }),
  }),
});

const isolated = Schema.is(
  Schema.Struct({
    automountServiceAccountToken: Schema.Literal(false),
    enableServiceLinks: Schema.Literal(false),
    restartPolicy: Schema.Literal("Never"),
    hostNetwork: disabled,
    hostPID: disabled,
    hostIPC: disabled,
    securityContext: Schema.Struct({
      runAsNonRoot: Schema.Literal(true),
      runAsUser: Schema.Literal(10001),
      runAsGroup: Schema.Literal(10001),
      fsGroup: Schema.Literal(10001),
      seccompProfile: Schema.Struct({ type: Schema.Literal("RuntimeDefault") }),
    }),
    volumes: Schema.Array(Schema.JsonObject),
    initContainers: Schema.Tuple([container]),
    containers: Schema.Tuple([container]),
    ephemeralContainers: Schema.optionalKey(Schema.Tuple([])),
    activeDeadlineSeconds: Schema.Number,
  }),
);

// Admission may add defaults, but never send credentials to a substituted image,
// command, user or mount, or to a Pod with another container sharing its data.
export function verifyPod(spec: Schema.JsonObject, expected: ReturnType<typeof podSpec>) {
  if (
    !isolated(spec) ||
    spec.activeDeadlineSeconds !== expected.activeDeadlineSeconds ||
    !isDeepStrictEqual(spec.volumes, expected.volumes)
  )
    throw new Error("Unexpected Kubernetes Pod.");

  for (const key of ["initContainers", "containers"] as const) {
    const actual = spec[key][0];
    const wanted = expected[key][0]!;

    if (
      actual.name !== wanted.name ||
      actual.image !== wanted.image ||
      !isDeepStrictEqual(actual.command, wanted.command) ||
      !isDeepStrictEqual(actual.volumeMounts, wanted.volumeMounts) ||
      !isDeepStrictEqual(actual.env, key === "containers" ? expected.containers[0]!.env : undefined)
    )
      throw new Error("Unexpected Kubernetes worker container.");
  }
}
