import { describe, expect, test } from "bun:test";
import { decodeBase64, decodeBase64Blocks } from "../../apps/mobile/src/api/base64.ts";
import { createPinnedTransport } from "../../apps/mobile/src/api/pinned-fetch.ts";
import { ProbeError } from "../../apps/mobile/src/api/route-probe.ts";
import { observeResponse } from "../../apps/mobile/src/api/stream-response.ts";
import { FakePinnedNative } from "./support/pinned-native.ts";

const pin = "a".repeat(64);
const other = "b".repeat(64);
const url = "https://192.0.2.10:24443/canopy.ui.v1.GatewayService/GetOverview";
const unary = { method: "POST", headers: { "content-type": "application/proto" }, body: new Uint8Array([8, 1]) };
const streaming = { ...unary, headers: { "content-type": "application/connect+proto" } };
const bytes = (...values: number[]) => new Uint8Array(values);
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(timing = { streamResponseMs: 40_000, probeMs: 2000 }) {
  const native = new FakePinnedNative();

  return { native, transport: createPinnedTransport(native, timing) };
}

async function opened(init: RequestInit = unary) {
  const { native, transport } = setup();
  const pending = transport.fetch(url, init, pin);
  const id = native.lastId();
  native.response(id, pin);

  return { native, transport, id, response: await pending };
}

describe("pinned native bridge", () => {
  test("the base64 fallback decodes every chunk length and byte the bridges emit, and rejects malformed chunks", () => {
    const every = Uint8Array.from({ length: 256 }, (_, index) => index);

    for (let length = 0; length <= 96; length++) {
      const source = Uint8Array.from({ length }, (_, index) => (index * 151 + length * 17) % 256);
      const encoded = Buffer.from(source).toString("base64");
      expect(decodeBase64Blocks(encoded)).toEqual(source);
      expect(decodeBase64(encoded)).toEqual(source);
    }

    const large = new Uint8Array(65_536).map((_, index) => every[(index * 7919) % 256]!);
    expect(decodeBase64Blocks(Buffer.from(large).toString("base64"))).toEqual(large);

    for (const malformed of ["A", "abc", "ab=c", "====", "A===", "abĀc", "ab c", "abcd=", "Zm9vémFy"])
      expect(() => decodeBase64Blocks(malformed), malformed).toThrow("Malformed response chunk.");
  });

  test("a streamed body keeps chunk order across empty and interleaved calls, then closes on end", async () => {
    const { native, transport } = setup();
    const first = transport.fetch(url, unary, pin);
    const firstId = native.lastId();
    const second = transport.fetch(url, unary, pin);
    const secondId = native.lastId();
    expect(firstId).not.toBe(secondId);
    expect(native.started.map((call) => [call.url, call.method, call.pin, call.headers["content-type"]])).toEqual([
      [url, "POST", pin, "application/proto"],
      [url, "POST", pin, "application/proto"],
    ]);

    native.response(secondId, pin, 200, { "content-type": "application/proto" });
    native.response(firstId, pin, 201);
    const [one, two] = await Promise.all([first, second]);
    expect([one.status, two.status, two.headers.get("content-type")]).toEqual([201, 200, "application/proto"]);

    native.data(firstId, bytes(1, 2));
    native.encoded(secondId, "");
    native.data(secondId, bytes(9));
    native.encoded(firstId, "");
    native.data(firstId, bytes(3));
    native.data(secondId, bytes(8, 7));
    native.end(secondId);
    native.data(firstId, bytes(4, 5, 6));
    native.end(firstId);
    native.data(firstId, bytes(99));
    native.end(firstId);

    expect(new Uint8Array(await one.arrayBuffer())).toEqual(bytes(1, 2, 3, 4, 5, 6));
    expect(new Uint8Array(await two.arrayBuffer())).toEqual(bytes(9, 8, 7));
    expect(native.listeners()).toBe(0);
    expect(native.canceled).toEqual([]);
  });

  test("a changed certificate fails the call before Connect sees headers and cancels it natively", async () => {
    const { native, transport } = setup();
    const changed = transport.fetch(url, streaming, pin);
    const changedId = native.lastId();
    native.response(changedId, other);
    const error = await changed.catch((cause: Error) => cause);
    expect(error).toBeInstanceOf(ProbeError);
    expect(error).toMatchObject({ code: "pin", message: "Computer certificate changed. Pair this phone again." });
    native.data(changedId, bytes(1));
    native.end(changedId);

    const rejected = transport.fetch(url, unary, pin);
    const rejectedId = native.lastId();
    native.error(rejectedId, "pin", "NSURLErrorCancelled");
    expect(await rejected.catch((cause: ProbeError) => cause.code)).toBe("pin");

    expect(native.canceled).toEqual([changedId, rejectedId]);
    expect(native.listeners()).toBe(0);
  });

  test("a failure after headers errors the body with the native code and stops listening", async () => {
    const { native, id, response } = await opened();
    const reader = response.body!.getReader();
    native.data(id, bytes(1, 2));
    expect(await reader.read()).toEqual({ done: false, value: bytes(1, 2) });
    native.error(id, "io", "NSURLErrorNetworkConnectionLost");

    const error = await reader.read().catch((cause: Error) => cause);
    expect(error).toBeInstanceOf(ProbeError);
    expect(error).toMatchObject({
      code: "NSURLErrorNetworkConnectionLost",
      message: "Connection interrupted. Try again. (NSURLErrorNetworkConnectionLost)",
    });
    expect(native.canceled).toEqual([id]);
    expect(native.listeners()).toBe(0);
  });

  test("a malformed chunk fails the call instead of delivering corrupt bytes", async () => {
    const { native, id, response } = await opened();
    const reader = response.body!.getReader();
    native.data(id, bytes(1));
    expect(await reader.read()).toEqual({ done: false, value: bytes(1) });
    native.encoded(id, "ab=c");
    native.data(id, bytes(2));

    await expect(reader.read()).rejects.toThrow("Connection interrupted. Try again.");
    expect(native.canceled).toEqual([id]);
    expect(native.listeners()).toBe(0);
  });

  test("aborting before or after headers cancels the native call once and ignores late events", async () => {
    const { native, transport } = setup();
    const early = new AbortController();
    const waiting = transport.fetch(url, { ...streaming, signal: early.signal }, pin);
    const earlyId = native.lastId();
    early.abort();
    await expect(waiting).rejects.toThrow("Request canceled");
    native.response(earlyId, pin);

    const late = new AbortController();
    const pending = transport.fetch(url, { ...unary, signal: late.signal }, pin);
    const lateId = native.lastId();
    native.response(lateId, pin);
    const reader = (await pending).body!.getReader();
    native.data(lateId, bytes(1));
    expect(await reader.read()).toEqual({ done: false, value: bytes(1) });
    late.abort();
    await expect(reader.read()).rejects.toThrow("Request canceled");
    native.data(lateId, bytes(2));
    native.end(lateId);

    const aborted = AbortSignal.abort();
    expect(() => transport.fetch(url, { ...unary, signal: aborted }, pin)).toThrow();

    expect(native.started.map((call) => call.id)).toEqual([earlyId, lateId]);
    expect(native.canceled).toEqual([earlyId, lateId]);
    expect(native.listeners()).toBe(0);
  });

  test("a consumer that stops reading cancels the native call without failing it", async () => {
    const { native, id, response } = await opened();
    const reader = response.body!.getReader();
    native.data(id, bytes(1));
    expect(await reader.read()).toEqual({ done: false, value: bytes(1) });
    await reader.cancel();
    native.error(id, "io", "ECONNRESET");

    expect(native.canceled).toEqual([id]);
    expect(native.listeners()).toBe(0);
  });

  test("only streaming calls give up when headers never arrive", async () => {
    const { native, transport } = setup({ streamResponseMs: 20, probeMs: 2000 });
    const stream = transport.fetch(url, streaming, pin);
    const streamId = native.lastId();
    const call = transport.fetch(url, unary, pin);
    const callId = native.lastId();
    let settled = false;
    void call.finally(() => {
      settled = true;
    });

    const error = await stream.catch((cause: Error) => cause);
    expect(error).toMatchObject({ code: "timeout" });
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(settled).toBe(false);
    native.response(callId, pin);
    expect((await call).status).toBe(200);
    expect(native.canceled).toEqual([streamId]);
  });

  test("a native start failure or a non-binary body leaves no listeners behind", async () => {
    const { native, transport } = setup();
    native.onStart = () => Promise.reject(new Error("bridge unavailable"));
    await expect(transport.fetch(url, unary, pin)).rejects.toThrow("Could not start secure request.");
    expect(native.canceled).toEqual([native.lastId()]);

    native.onStart = undefined;
    expect(() => transport.fetch(url, { ...unary, body: "{}" }, pin)).toThrow("require binary protobuf");
    expect(native.started).toHaveLength(1);
    expect(native.listeners()).toBe(0);
  });

  test("a body over the RPC limit is rejected locally without demoting the route", async () => {
    const { native, id, response } = await opened();
    const failures: Error[] = [];
    let activity = 0;

    const observed = observeResponse(
      response,
      (error) => failures.push(error),
      () => activity++,
      4,
    );

    const body = observed.arrayBuffer();
    native.data(id, bytes(1, 2, 3));
    await tick();
    native.data(id, bytes(4, 5));

    await expect(body).rejects.toThrow("Response is too large.");
    expect(native.canceled).toEqual([id]);
    expect(native.listeners()).toBe(0);
    expect(failures).toEqual([]);
    expect(activity).toBe(2);
  });
});

describe("pinned native probe", () => {
  test("a probe accepts only the paired certificate and reports native failure codes", async () => {
    const { native, transport } = setup();
    await transport.probe("https://[fd7a:115c::1]:24443", pin);
    await transport.probe("https://canopy.example", pin);
    expect(native.probes.map(({ host, port, pin: value }) => [host, port, value])).toEqual([
      ["fd7a:115c::1", 24443, pin],
      ["canopy.example", 443, pin],
    ]);

    const results = [
      { ok: true, fingerprint: other },
      { ok: false, kind: "pin" },
      { ok: false, kind: "connect", code: "ENOTFOUND" },
      { ok: false, kind: "connect" },
    ];

    const codes: string[] = [];

    for (const result of results) {
      native.onProbe = () => Promise.resolve(result);
      codes.push(
        await transport.probe("https://192.0.2.10:24443", pin).then(
          () => "accepted",
          (error: ProbeError) => error.code,
        ),
      );
    }

    expect(codes).toEqual(["pin", "pin", "ENOTFOUND", "unknown"]);
    expect(native.canceledProbes).toEqual(native.probes.map((probe) => probe.id));
  });

  test("a lookup that never settles times out, and abort rejects with the caller's reason", async () => {
    const { native, transport } = setup({ streamResponseMs: 40_000, probeMs: 20 });
    native.onProbe = () => new Promise(() => {});
    const timeout = await transport.probe("https://192.0.2.10:24443", pin).catch((error: Error) => error);
    expect(timeout).toBeInstanceOf(ProbeError);
    expect(timeout).toMatchObject({ code: "timeout" });
    expect(native.canceledProbes).toEqual([native.probes[0]!.id]);

    const canceled = new Map<string, () => void>();
    native.onProbe = (id) =>
      new Promise((resolve) => canceled.set(id, () => resolve({ ok: false, kind: "connect", code: "canceled" })));
    const controller = new AbortController();
    const probe = transport.probe("https://192.0.2.10:24443", pin, controller.signal, 60_000);
    const id = native.probes[1]!.id;
    controller.abort(new Error("Route check canceled"));
    expect(native.canceledProbes).toEqual([native.probes[0]!.id, id]);
    canceled.get(id)!();
    await expect(probe).rejects.toThrow("Route check canceled");
  });
});
