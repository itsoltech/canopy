import "reflect-metadata";
import { expect, test } from "bun:test";
import { getCACertificates, setDefaultCACertificates } from "node:tls";
import { BasicConstraintsExtension, SubjectAlternativeNameExtension, X509CertificateGenerator } from "@peculiar/x509";
import { postPinnedStatus } from "../../connectors/oauth-egress.ts";
import { OAuthConnectFailure, type Address } from "../../connectors/oauth-network.ts";
import { validSignatureHeader, webhookTransport } from "./http.ts";

const publicV4 = { address: "1.1.1.1", family: 4 };
const publicV6 = { address: "2606:4700::1111", family: 6 };
const privateV4 = { address: "10.1.2.3", family: 4 };
const url = "https://receiver.example.test/events?channel=private";
const signal = new AbortController().signal;

const signed = {
  url,
  authType: "hmac_sha256",
  signatureHeader: "X-Receiver-Signature",
  secret: "fixture-key",
  body: '{ "message": "Zażółć 🌲" }\n',
  signal,
} as const;

const invalidUrl = /^Use a public HTTPS webhook URL\.$/;
const deliveryFailed = /^Webhook delivery failed\.$/;

test("creation and delivery reject insecure URLs and non-public literals before contacting a host", async () => {
  const calls: string[] = [];

  const http = webhookTransport(
    async (host) => {
      calls.push(host);

      return [publicV4];
    },
    async (endpoint) => {
      calls.push(endpoint.host);

      return 200;
    },
  );

  for (const endpoint of [
    "http://receiver.example.test",
    "https:receiver.example.test",
    "https://name:password@receiver.example.test/",
    "https://receiver.example.test/path#fragment",
    "https://receiver.example.test:0/path",
    "https://localhost/",
    "https://a.localhost./",
    "https://0.0.0.0/",
    "https://127.1/",
    "https://0x7f000001/",
    "https://2130706433/",
    "https://10.2.3.4/",
    "https://100.100.100.200/",
    "https://169.254.169.254/latest/",
    "https://168.63.129.16/",
    "https://172.31.0.1/",
    "https://192.168.0.1/",
    "https://[::1]/",
    "https://[fe80::1]/",
    "https://[fd00:ec2::254]/",
    "https://[::ffff:127.0.0.1]/",
    "https://[64:ff9b::a00:1]/",
    "https://[2002:7f00:1::]/",
  ]) {
    await expect(http.validateWebhookUrl(endpoint, signal)).rejects.toThrow(invalidUrl);
    await expect(http.sendWebhook({ ...signed, url: endpoint })).rejects.toThrow(deliveryFailed);
  }

  expect(calls).toEqual([]);
});

test("each delivery pins a fresh DNS answer and rejects rebinding, mixed and malformed answers", async () => {
  const hosts: string[] = [];
  const sent: Address[] = [];
  let answers = [publicV4];

  const http = webhookTransport(
    async (host) => {
      hosts.push(host);

      return answers;
    },
    async (_endpoint, address) => {
      sent.push(address);

      return 204;
    },
  );

  await http.validateWebhookUrl(url, signal);
  answers = [publicV6];
  expect(await http.sendWebhook(signed)).toBe(204);
  answers = [privateV4];
  await expect(http.sendWebhook(signed)).rejects.toThrow(deliveryFailed);
  expect(hosts).toEqual(Array(3).fill("receiver.example.test"));

  for (answers of [
    [],
    [publicV4, privateV4],
    [publicV4, { address: "::ffff:10.1.2.3", family: 6 }],
    [publicV4, { address: "not-an-address", family: 4 }],
    [{ ...publicV4, family: 6 }],
  ]) {
    await expect(http.validateWebhookUrl(url, signal)).rejects.toThrow(invalidUrl);
    await expect(http.sendWebhook(signed)).rejects.toThrow(deliveryFailed);
  }

  expect(sent).toEqual([publicV6]);
});

test("only failed TCP dials may try another IP and transport failures discard private details", async () => {
  const attempts: Address[] = [];

  const http = webhookTransport(
    async () => [publicV6, publicV4, publicV6],
    async (endpoint, address, headers) => {
      attempts.push(address);

      if (address.family === 6) throw new OAuthConnectFailure("ECONNREFUSED");
      throw new Error(`${endpoint.href} ${headers.get("authorization")}`);
    },
  );

  await expect(http.sendWebhook({ ...signed, authType: "bearer" })).rejects.toThrow(deliveryFailed);
  expect(attempts).toEqual([publicV6, publicV4]);
});

test("abort releases blocked DNS and prevents a late resolution from starting a POST", async () => {
  const dns = Promise.withResolvers<Address[]>();
  const controller = new AbortController();
  let posts = 0;

  const http = webhookTransport(
    () => dns.promise,
    async () => {
      posts++;

      return 200;
    },
  );

  const pending = Promise.allSettled([
    http.validateWebhookUrl(url, controller.signal),
    http.sendWebhook({ ...signed, signal: controller.signal }),
  ]);

  controller.abort(new Error("private abort reason"));
  expect(await pending).toEqual([
    { status: "rejected", reason: new Error("Use a public HTTPS webhook URL.") },
    { status: "rejected", reason: new Error("Webhook delivery failed.") },
  ]);
  dns.resolve([publicV4]);
  expect(await http.sendWebhook(signed)).toBe(200);
  expect(posts).toBe(1);
});

test("bearer and unsigned requests omit signatures, and unsafe headers never reach the wire", async () => {
  const sent: Headers[] = [];

  const http = webhookTransport(
    async () => [publicV4],
    async (_endpoint, _address, headers) => {
      sent.push(headers);

      return 202;
    },
  );

  for (const signatureHeader of [
    "Host",
    "conTenT-lEnGth",
    "Content-Type",
    "Connection",
    "Transfer-Encoding",
    "Authorization",
    "Cookie",
    "Proxy-Authorization",
    "X-Forwarded-Host",
    "Bad Header",
    "X-Key\r\nHost",
  ]) {
    expect(validSignatureHeader(signatureHeader)).toBe(false);
    await expect(http.sendWebhook({ ...signed, signatureHeader })).rejects.toThrow(deliveryFailed);
  }

  await expect(http.sendWebhook({ ...signed, authType: "bearer", secret: "token\r\nHost: injected" })).rejects.toThrow(
    deliveryFailed,
  );
  expect(await http.sendWebhook({ ...signed, authType: "bearer" })).toBe(202);
  expect(await http.sendWebhook({ ...signed, authType: "none" })).toBe(202);
  expect(sent.map((headers) => headers.get("authorization"))).toEqual(["Bearer fixture-key", null]);
  expect(sent.map((headers) => headers.get(signed.signatureHeader))).toEqual([null, null]);
});

// Route verified public answers to isolated local receivers at the TCP boundary.
const local = webhookTransport(
  async () => [publicV4],
  (endpoint, _address, headers, signal, body) =>
    postPinnedStatus(endpoint, { address: "127.0.0.1", family: 4 }, headers, signal, body),
);

test("abort closes the pinned socket even when TLS negotiation never completes", async () => {
  const started = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();

  const listener = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      data() {
        started.resolve();
      },
      close() {
        closed.resolve();
      },
    },
  });

  try {
    const controller = new AbortController();
    const endpoint = `https://receiver.example.invalid:${listener.port}`;
    const delivery = local.sendWebhook({ ...signed, url: endpoint, signal: controller.signal });
    await started.promise;
    controller.abort();
    await expect(delivery).rejects.toThrow(deliveryFailed);
    await closed.promise;
  } finally {
    listener.stop(true);
  }
});

async function tlsFor(hostname: string) {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);

  const cert = await X509CertificateGenerator.createSelfSigned({
    name: `CN=${hostname}`,
    keys,
    signingAlgorithm: { name: "ECDSA", hash: "SHA-256" },
    extensions: [
      new BasicConstraintsExtension(true),
      new SubjectAlternativeNameExtension([{ type: "dns", value: hostname }]),
    ],
  });

  const key = Buffer.from(await crypto.subtle.exportKey("pkcs8", keys.privateKey)).toString("base64");

  return { cert: cert.toString("pem"), key: `-----BEGIN PRIVATE KEY-----\n${key}\n-----END PRIVATE KEY-----\n` };
}

test("a pinned TLS POST signs the exact UTF-8 bytes, verifies the hostname and never follows redirects", async () => {
  const hostname = "receiver.example.invalid";
  const tls = await tlsFor(hostname);
  const trusted = getCACertificates();
  const requests: { request: Request; body: string }[] = [];

  const receiver = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    tls,
    async fetch(request) {
      requests.push({ request, body: await request.text() });

      return new Response("private response", { status: 307, headers: { location: "/forwarded" } });
    },
  });

  try {
    setDefaultCACertificates([...trusted, tls.cert]);
    const host = `${hostname}:${receiver.port}`;
    const endpoint = `https://${host}/events?channel=private`;
    const before = Math.floor(Date.now() / 1000);
    expect(await local.sendWebhook({ ...signed, url: endpoint })).toBe(307);
    const after = Math.floor(Date.now() / 1000);
    await expect(local.sendWebhook({ ...signed, url: endpoint.replace(hostname, "wrong.invalid") })).rejects.toThrow(
      deliveryFailed,
    );
    expect(requests).toHaveLength(1);
    const { request, body } = requests[0]!;
    expect(request.method).toBe("POST");
    expect(request.url).toBe(endpoint);
    expect(request.headers.get("host")).toBe(host);
    expect(request.headers.get("content-type")).toBe("application/json");
    expect(request.headers.has("authorization")).toBe(false);
    expect(body).toBe(signed.body);
    const signature = request.headers.get(signed.signatureHeader);
    const timestamp = Number(signature?.match(/^t=(\d+),/)?.[1]);
    expect(timestamp).toBeGreaterThanOrEqual(before);
    expect(timestamp).toBeLessThanOrEqual(after);
    const digest = new Bun.CryptoHasher("sha256", signed.secret).update(`${timestamp}.${body}`).digest("hex");
    expect(signature).toBe(`t=${timestamp},v1=${digest}`);
  } finally {
    setDefaultCACertificates(trusted);
    await receiver.stop(true);
  }
});
