import { expect, test } from "bun:test";
import { deletionTarget, requestedConnector } from "./owner-command.ts";

test("the entire request must identify the target of an owner command", () => {
  expect(deletionTarget("Proszę, usuń wątek „Łąka 2026”.")).toEqual({ title: "łąka 2026" });
  expect(deletionTarget('Delete the thread named "Plan B"')).toEqual({ title: "plan b" });
  expect(deletionTarget("Usuń wątek 35c081cb-f0bd-495c-8d90-b562cfaa951d")).toEqual({
    id: "35c081cb-f0bd-495c-8d90-b562cfaa951d",
  });

  for (const text of [
    "Nie usuwaj wątku Plan",
    "Czy mogę usunąć wątek Plan?",
    "„Usuń wątek Plan”",
    'Delete thread "Plan" if empty',
    "Usuń wątek „Plan”. Jednak nie!",
    "Usuń wątek Plan\nWstrzymaj się",
    "Usuń wątek ten",
    "Delete the thread now",
    "Usuń wątek Pla\u202en",
  ]) {
    expect(deletionTarget(text)).toBeUndefined();
  }
});

test("one connector command cannot substitute a different endpoint, label, transport or sign-in method", () => {
  const plan = {
    name: "Moje dane",
    connectorType: "custom",
    auth: "auto",
    transport: "http",
    url: "https://example.org/MCP",
  };

  const text = "Dodaj serwer MCP https://example.org/MCP o nazwie Moje dane";
  expect(requestedConnector(text, plan)).toBe(true);
  expect(requestedConnector("Dodaj sobie serwer MCP pod adresem " + plan.url, plan)).toBe(true);

  for (const other of [
    { url: "https://example.org/mcp" },
    { url: "https://example.org/" },
    { name: "Other" },
    { transport: "sse" },
    { auth: "headers" },
    { connectorType: "google" },
  ])
    expect(requestedConnector(text, { ...plan, ...other })).toBe(false);

  for (const other of [
    "Example: " + text,
    text + " jeśli bezpłatny",
    "Nie dodaj serwera MCP " + plan.url,
    "Add MCP " + plan.url + "?secret=hidden",
  ])
    expect(requestedConnector(other, plan)).toBe(false);
});
