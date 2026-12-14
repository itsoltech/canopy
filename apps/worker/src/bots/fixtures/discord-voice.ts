import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { resolveProfiles } from "../../providers/profiles.ts";

// Use the real native profile and app-server. ChatGPT enables tools that API-key profiles don't.
export function voiceDevice(root: string, home: string, origin: string) {
  const account = crypto.randomUUID();

  const claims = {
    email: "voice-fixture@example.invalid",
    exp: Math.floor(Date.now() / 1000) + 3600,
    "https://api.openai.com/auth": {
      chatgpt_account_id: account,
      chatgpt_user_id: crypto.randomUUID(),
      chatgpt_plan_type: "plus",
    },
  };

  const token = [
    Buffer.from('{"alg":"none"}').toString("base64url"),
    Buffer.from(JSON.stringify(claims)).toString("base64url"),
    "fictional",
  ].join(".");

  mkdirSync(home, { recursive: true });
  writeFileSync(
    join(home, "config.toml"),
    'developer_instructions="private recall"\ncli_auth_credentials_store="file"',
  );
  writeFileSync(
    join(home, "auth.json"),
    JSON.stringify({
      auth_mode: "chatgpt",
      OPENAI_API_KEY: null,
      tokens: { id_token: token, access_token: token, refresh_token: crypto.randomUUID(), account_id: account },
      last_refresh: new Date().toISOString(),
    }),
    { mode: 0o600 },
  );

  // Redirect both the ordinary login probe and the isolated voice process to the local fixture.
  const executable = join(root, "local-codex");
  const marker = join(root, "voice-home");

  const overrides = [
    `openai_base_url="${origin}/v1"`,
    `chatgpt_base_url="${origin}/backend-api"`,
    `experimental_realtime_webrtc_call_base_url="${origin}/v1"`,
    `experimental_realtime_ws_base_url="${origin}/v1"`,
    "analytics.enabled=false",
  ]
    .map((value) => `-c '${value}'`)
    .join(" ");

  writeFileSync(
    executable,
    [
      "#!/bin/sh",
      'if [ "$CODEX_HOME" != "$DEVICE_HOME" ]; then echo "$CODEX_HOME" > "$VOICE_MARKER"; fi',
      `exec codex "$@" ${overrides}`,
    ].join("\n"),
    { mode: 0o700 },
  );

  const env = {
    DEVICE_HOME: home,
    VOICE_MARKER: marker,
    CODEX_API_KEY: "",
    OPENAI_API_KEY: "",
    CODEX_ACCESS_TOKEN: "",
    CODEX_SQLITE_HOME: "",
    CODEX_REFRESH_TOKEN_URL_OVERRIDE: `${origin}/oauth/token`,
    HTTP_PROXY: origin,
    HTTPS_PROXY: origin,
    ALL_PROXY: origin,
    NO_PROXY: "127.0.0.1",
  };

  return {
    authorized: (request: Request) => request.headers.get("authorization") === `Bearer ${token}`,
    voiceHome: () => readFileSync(marker, "utf8").trim(),
    profiles: resolveProfiles(
      [
        {
          id: "native",
          providers: ["codex"],
          kind: "native",
          runtime: { executablePath: executable },
          env: Object.entries(env).map(([name, value]) => ({ name, value })),
        },
      ],
      ["codex"],
    ),
  };
}
