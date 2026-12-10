import { expect, test } from "bun:test";
import { totalmem } from "node:os";
import { windowsMemorySource } from "./windows-memory-pressure.ts";

test.skipIf(process.platform !== "win32")("GetPerformanceInfo is read with the layout of the running Windows", () => {
  const sample = windowsMemorySource()();

  // os.totalmem() reads the same page count through GlobalMemoryStatusEx, so a shifted
  // field or a wrong page size cannot agree with it.
  expect(Math.abs(sample.physicalTotal - totalmem())).toBeLessThan(totalmem() / 100);
  expect(sample.physicalAvailable).toBeGreaterThan(0);
  // A running system has committed memory, and its limit covers at least a large part of RAM.
  expect(sample.commitHeadroom).toBeLessThan(sample.commitLimit);
  expect(sample.commitLimit).toBeGreaterThan(sample.physicalTotal / 2);
});
