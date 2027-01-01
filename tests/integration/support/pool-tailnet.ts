import { randomBytes } from "node:crypto";
import { Schema } from "effect";
import type { NetworkAccess } from "../../../apps/gateway/src/network/network.ts";

const command = Schema.decodeUnknownSync(
  Schema.Struct({
    user: Schema.Literal("root"),
    command: Schema.String,
    stdin: Schema.optionalKey(Schema.String),
  }),
);

function result(success: boolean) {
  return Response.json({ ok: true, success, exitCode: success ? 0 : 1, timedOut: false });
}

const createKey = Schema.decodeUnknownSync(
  Schema.Struct({
    expirySeconds: Schema.Literal(300),
    capabilities: Schema.Struct({
      devices: Schema.Struct({
        create: Schema.Struct({
          reusable: Schema.Literal(false),
          ephemeral: Schema.Literal(true),
          preauthorized: Schema.Literal(true),
          tags: Schema.Tuple([Schema.Literal("tag:canopy-worker")]),
        }),
      }),
    }),
  }),
  { onExcessProperty: "error" },
);

export class PoolTailnet {
  readonly secret = "tskey-client-fixture-" + randomBytes(32).toString("hex");
  private readonly token = randomBytes(24).toString("hex");
  private readonly keys = new Set<string>();
  readonly joined: string[] = [];
  issued = 0;
  reachable = false;
  reject = false;
  denyJoin = false;

  constructor(private readonly network?: NetworkAccess) {}

  accepts(key: string) {
    return this.keys.delete(key);
  }

  intercept() {
    const original = globalThis.fetch;
    globalThis.fetch = Object.assign(
      async (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
        (await this.respond(new Request(input, init))) ?? new Response(null, { status: 400 }),
      { preconnect: original.preconnect },
    );

    return () => {
      globalThis.fetch = original;
    };
  }

  async respond(request: Request) {
    if (request.redirect !== "error") throw new Error();

    if (request.url === "https://api.tailscale.com/api/v2/oauth/token" && request.method === "POST") {
      const form = new URLSearchParams(await request.text());

      if (
        form.get("client_secret") !== this.secret ||
        form.get("scope") !== "auth_keys" ||
        form.get("tags") !== "tag:canopy-worker" ||
        form.get("grant_type") !== "client_credentials"
      )
        throw new Error();

      if (this.reject) return Response.json({ error: this.secret }, { status: 403 });

      return Response.json({ access_token: this.token });
    }

    if (request.url === "https://api.tailscale.com/api/v2/tailnet/-/keys" && request.method === "POST") {
      if (request.headers.get("authorization") !== "Bearer " + this.token) throw new Error();
      createKey(await request.json());
      const key = "tskey-auth-" + randomBytes(24).toString("hex");
      this.keys.add(key);
      this.issued++;

      return Response.json({ key });
    }

    const body = await request.text();
    const wire = request.url + JSON.stringify([...request.headers]) + body;

    if (wire.includes(this.secret) || wire.includes(this.token)) throw new Error();
    const id = /^https:\/\/boat\.dev\/api\/v1\/sandboxes\/(bx_\w+)\/commands$/.exec(request.url)?.[1];

    if (!id || !this.network) return;
    const { command: script, stdin } = command(JSON.parse(body));

    if (script.includes("canopy-worker pool-network")) {
      if (!stdin || !script.includes("canopy --")) throw new Error();

      const route = Schema.decodeSync(
        Schema.fromJsonString(
          Schema.Struct({
            key: Schema.String,
            gatewayUrl: Schema.String,
            fingerprint: Schema.String,
          }),
        ),
      )(stdin, { onExcessProperty: "error" });

      if (
        !this.accepts(route.key) ||
        script.includes(route.key) ||
        route.gatewayUrl !== "https://100.64.1.2:" + this.network.port ||
        route.fingerprint !== this.network.fingerprint
      )
        throw new Error();
      this.joined.push(id);

      return result(true);
    }

    if (script.includes("enroll")) {
      if (
        !this.joined.includes(id) ||
        !script.includes("https://127.0.0.1:9443") ||
        !script.includes("--fixed-route") ||
        !script.includes(this.network.fingerprint) ||
        script.includes("enable --now")
      )
        throw new Error();

      return;
    }

    if (script.includes("--auth-key=file:/dev/stdin")) {
      if (
        !stdin ||
        !this.keys.delete(stdin.trim()) ||
        script.includes(stdin.trim()) ||
        !script.includes(this.network.fingerprint) ||
        !script.includes("'100.64.1.2' '" + this.network.port + "'")
      )
        throw new Error();

      if (this.denyJoin) return result(false);
      this.joined.push(id);
      this.reachable = true;

      return result(true);
    }

    if (!stdin && script.includes("openssl s_client") && script.includes(this.network.fingerprint))
      return result(this.reachable);

    if (!stdin && script.includes("systemctl start canopy-worker.service") && this.reachable) return result(true);

    throw new Error();
  }
}
