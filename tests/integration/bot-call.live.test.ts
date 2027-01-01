/**
 * CANOPY_LIVE=1 CANOPY_LIVE_BOT_CALL=1 with the live CLIProxyAPI environment.
 * Requires Chromium (CANOPY_LIVE_CHROME), and eSpeak or FFmpeg with flite.
 * Run the production media client without rendering UI. Only the worker gets the proxy credentials.
 */
import { test } from "bun:test";
import { join } from "node:path";
import { fromJsonString, toJson } from "@bufbuild/protobuf";
import { CodexVoiceEventSchema, Provider, ui } from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { sseResponse } from "../../apps/web/src/lib/server/sse.ts";
import { qualityStack, type QualityStack } from "./support/bot-quality-stack.ts";
import { eventually } from "./support/gateway.ts";

const enabled = process.env["CANOPY_LIVE"] === "1" && process.env["CANOPY_LIVE_BOT_CALL"] === "1";
const temp = tempDirs();
const sentence = "My favorite color is purple";

function speech() {
  const synth = Bun.which("espeak-ng") ?? Bun.which("espeak");

  const command = synth
    ? [synth, "--stdout", sentence]
    : [
        "ffmpeg",
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        `flite=text=${sentence}:voice=slt`,
        "-ar",
        "24000",
        "-f",
        "wav",
        "pipe:1",
      ];

  const audio = Bun.spawnSync(command, { stderr: "ignore", env: { PATH: process.env["PATH"] } });

  if (!audio.success || !audio.stdout.length) throw new Error("Missing speech generator");

  return audio.stdout;
}

async function clientBundle() {
  const build = await Bun.build({
    target: "browser",
    entrypoints: [join(import.meta.dir, "../../apps/web/src/lib/features/voice/voice-client.ts")],
  });

  if (!build.success || !build.outputs[0]) throw new Error("Voice client bundle failed");

  return build.outputs[0];
}

// Feed the utterance only after ICE connects. End at the audio boundary, without waiting for a transcript.
function page(botId: string) {
  return `<!doctype html><script type="module">
    const report = state => fetch("/" + state, {method: "POST"});
    try {
      const {VoiceCall} = await import("/client.js");
      const context = new AudioContext();
      await context.resume();
      const source = context.createBufferSource();
      source.buffer = await context.decodeAudioData(await (await fetch("/speech")).arrayBuffer());
      const mic = context.createMediaStreamDestination();
      source.connect(mic);
      const track = mic.stream.getAudioTracks()[0];
      navigator.mediaDevices.getUserMedia = async () => mic.stream;
      let ending;
      const call = new VoiceCall(
        () => {},
        () => {
          report("connected");
          source.start();
        },
        error => {
          const finished = !error && ending && performance.now() - ending >= 1000 && track.readyState === "ended";
          report(finished ? "finished" : "failed");
          context.close();
        }
      );
      source.onended = () => {
        if (!track.enabled) return report("failed");
        ending = performance.now();
        call.finishSpeaking();
        call.finishSpeaking();
        if (track.enabled) report("failed");
      };
      await call.start({botId: ${JSON.stringify(botId)}});
    } catch { report("failed"); }
  </script>`;
}

function bridge(stack: QualityStack, botId: string, client: Bun.BuildArtifact, audio: Uint8Array) {
  const entry = "/" + crypto.randomUUID();
  const cookie = "call=" + crypto.randomUUID();
  const done = Promise.withResolvers<boolean>();
  let phase = "loading the isolated Chrome client";
  let offered = false;

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 75,
    maxRequestBodySize: 128 * 1024,
    async fetch(request, site) {
      const path = new URL(request.url).pathname;

      if (request.headers.get("host") !== site.url.host) return new Response(null, { status: 403 });

      if (path === entry) {
        phase = "preparing synthetic microphone input";

        return new Response(page(botId), {
          headers: {
            "Content-Type": "text/html",
            "Set-Cookie": cookie + "; SameSite=Strict; HttpOnly; Path=/",
            "Referrer-Policy": "no-referrer",
          },
        });
      }

      if (request.headers.get("cookie") !== cookie) return new Response(null, { status: 403 });

      if (path === "/client.js") return new Response(client, { headers: { "Content-Type": "text/javascript" } });

      if (path === "/speech") return new Response(new Uint8Array(audio), { headers: { "Content-Type": "audio/wav" } });

      if (request.method !== "POST" || request.headers.get("origin") !== site.url.origin)
        return new Response(null, { status: 403 });

      if (path === "/api/voice" && !offered) {
        offered = true;
        phase = "starting the Codex bot call";
        const input = fromJsonString(ui.WatchCodexVoiceRequestSchema, await request.text());

        if (input.botId !== botId || !input.sdp) throw new Error("Invalid call");

        return sseResponse(
          request,
          (signal) => stack.gw.api.watchCodexVoice({ botId, sdp: input.sdp }, { signal, timeoutMs: 60_000 }),
          (event) => {
            if (event.state === "connecting") phase = "negotiating CLIProxyAPI Realtime (POST /v1/live)";

            if (event.state === "answer") phase = "connecting WebRTC and the Realtime WebSocket";

            if (event.state === "error" && event.detail.includes("timed out"))
              phase = "opening the Realtime WebSocket (timeout)";

            return toJson(CodexVoiceEventSchema, event);
          },
        );
      }

      if (path === "/connected") phase = "streaming speech and ending the call";
      else done.resolve(path === "/finished" && offered);

      return new Response(null, { status: 204 });
    },
    error() {
      done.resolve(false);

      return new Response(null, { status: 500 });
    },
  });

  return { server, url: new URL(entry, server.url).href, done: done.promise, phase: () => phase };
}

async function runCall(chrome: string, site: ReturnType<typeof bridge>) {
  const profile = temp("canopy-call-browser-");

  const process = Bun.spawn(
    [
      chrome,
      "--headless",
      "--no-first-run",
      "--disable-background-networking",
      "--disable-sync",
      "--disable-extensions",
      "--disable-dev-shm-usage",
      "--use-fake-device-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
      "--mute-audio",
      "--user-data-dir=" + profile,
      site.url,
    ],
    { stdout: "ignore", stderr: "ignore", env: { HOME: profile, TMPDIR: profile } },
  );

  const timeout = Promise.withResolvers<boolean>();
  const timer = setTimeout(() => timeout.resolve(false), 70_000);

  try {
    return await Promise.race([site.done, process.exited.then(() => false), timeout.promise]);
  } finally {
    clearTimeout(timer);
    process.kill();
    await process.exited;
  }
}

async function transcript(stack: QualityStack, botId: string) {
  const turns = stack.db.query<{ id: string; status: string }, [string]>(
    "SELECT id,status FROM bot_turns WHERE bot_id=? AND client_request_id='voice:'||id",
  );

  const rows = await eventually(
    async () => turns.all(botId),
    (values) => values.length === 1 && ["completed", "interrupted", "failed"].includes(values[0]?.status ?? ""),
    20_000,
  );

  const [turn] = rows;

  if (rows.length !== 1 || !turn || !["completed", "interrupted"].includes(turn.status)) return false;

  const messages = stack.db
    .query<{ text: string }, [string, string]>(
      `SELECT text FROM bot_messages WHERE bot_id=? AND turn_id=? AND sender_id='user' AND kind='message'
     AND message_key LIKE 'voice:%' ORDER BY seq`,
    )
    .all(botId, turn.id);

  return messages.flatMap(({ text }) => text.match(/\bpurple\b/gi) ?? []).length === 1;
}

test.skipIf(!enabled)(
  "CLIProxyAPI bot call preserves the final spoken word once on immediate hang-up",
  async () => {
    const url = process.env["CANOPY_LIVE_CLIPROXYAPI_URL"];
    const key = process.env["CANOPY_LIVE_CLIPROXYAPI_KEY"];
    const chrome = process.env["CANOPY_LIVE_CHROME"] || Bun.which("chromium") || Bun.which("google-chrome");

    if (!url || !key) throw new Error("Bot call requires the live CLIProxyAPI URL and key");

    if (!chrome) throw new Error("Set CANOPY_LIVE_CHROME to a Chromium executable");
    let stage = "synthesizing speech with eSpeak or FFmpeg flite";

    try {
      const audio = speech();
      stage = "building the browser voice client";
      const client = await clientBundle();
      stage = "starting the isolated SQLite gateway and CLIProxyAPI worker";
      const stack = await qualityStack(url, key);

      try {
        stage = "creating the CLIProxyAPI bot";
        const botId = await stack.actor("bot");
        const { bot } = await stack.gw.api.getBot({ botId });

        if (bot?.configuration?.provider !== Provider.CODEX || bot.configuration.providerInstance !== "cliproxyapi")
          throw new Error("Wrong profile");
        stage = "starting isolated Chrome";
        const site = bridge(stack, botId, client, audio);

        try {
          if (!(await runCall(chrome, site))) {
            stage = site.phase();
            throw new Error("Call failed");
          }
        } finally {
          await site.server.stop(true);
        }

        stage = "checking the final user transcript and call count";

        if (!(await transcript(stack, botId))) throw new Error("Transcript missing or duplicated");
        stage = "closing the isolated stack";
      } finally {
        await stack.close();
      }
    } catch {
      throw new Error(`Bot call failed during ${stage} (details redacted)`);
    }
  },
  200_000,
);
