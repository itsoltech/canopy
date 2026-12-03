import { expect, test } from "bun:test";
import { AppUpdateHistory } from "./app-update-history.ts";

test("device-local history survives restart and dismissal, keeps the actual range, and resets on downgrade", () => {
  let saved = "";
  const history = new AppUpdateHistory((raw) => (saved = raw));
  history.load(null);
  expect(history.observe("0.2.0-nightly.133")).toBe(false);
  expect(history.observe("0.2.0-nightly.146")).toBe(true);
  expect(history.range).toEqual({ from: "0.2.0-nightly.133", to: "0.2.0-nightly.146" });
  const restarted = new AppUpdateHistory((raw) => (saved = raw));
  restarted.load(saved);
  expect(restarted.observe("0.2.0-nightly.146")).toBe(false);
  expect(restarted.range).toEqual(history.range);
  expect(restarted.observe("0.2.0-nightly.100")).toBe(false);
  expect(restarted.range).toBeUndefined();
  expect(restarted.observe("0.2.0-nightly.101")).toBe(true);
  const otherDevice = new AppUpdateHistory(() => {});
  otherDevice.load(null);
  expect(otherDevice.observe("0.2.0-nightly.146")).toBe(false);
  expect(otherDevice.range).toBeUndefined();
});
