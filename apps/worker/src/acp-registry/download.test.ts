import { expect, mock, test } from "bun:test";
import { z } from "zod";
import { publisherJson, releaseVersion } from "../cli-tools/publisher-metadata.ts";
import { openDownload } from "./download.ts";

const manifest = "https://publisher.example/manifests/darwin_arm64.json";
const ipv6 = { address: "2606:4700::1111", family: 6 };
const ipv4 = { address: "1.1.1.1", family: 4 };

test("a refused IPv6 address falls back to IPv4 from the same lookup for the release manifest", async () => {
  const resolve = mock(async () => [ipv6, { address: "2606:4700::1001", family: 6 }, ipv4]);
  const attempts: string[] = [];

  const result = await publisherJson(
    manifest,
    z.object({ version: releaseVersion }),
    new AbortController().signal,
    undefined,
    (url, signal) =>
      openDownload(url, signal, {
        resolve,
        connect: async (target, address) => {
          expect(target.href).toBe(manifest);
          attempts.push(address.address);

          if (address.family === 6) throw Object.assign(new Error("connection refused"), { code: "ECONNREFUSED" });

          return {
            status: 200,
            headers: new Headers(),
            body: new Blob(['{"version":"1.5.20"}']).stream(),
            close() {},
          };
        },
      }),
  );

  expect(result.version).toBe("1.5.20");
  expect(attempts).toEqual([ipv6.address, ipv4.address]);
  expect(resolve).toHaveBeenCalledTimes(1);
});

test("a private address anywhere in the redirect's DNS answers blocks all connection attempts for that hop", async () => {
  const resolve = async (host: string) =>
    host === "publisher.example" ? [ipv6] : [ipv4, { address: "127.0.0.1", family: 4 }];

  const connect = mock(async () => ({
    status: 302,
    headers: new Headers({ location: "https://cdn.example/release" }),
    body: new Blob().stream(),
    close() {},
  }));

  await expect(openDownload(manifest, new AbortController().signal, { resolve, connect })).rejects.toThrow(
    "public address",
  );
  expect(connect).toHaveBeenCalledTimes(1);
});

test("a certificate failure is returned without trying another address", async () => {
  const failure = Object.assign(new Error("certificate name mismatch"), { code: "ERR_TLS_CERT_ALTNAME_INVALID" });

  const connect = mock(async () => {
    throw failure;
  });

  await expect(
    openDownload(manifest, new AbortController().signal, { resolve: async () => [ipv6, ipv4], connect }),
  ).rejects.toBe(failure);
  expect(connect).toHaveBeenCalledTimes(1);
});
