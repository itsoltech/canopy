import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { qualifyId, REMOTE_THREADS } from "@canopy/domain/computers";
import { remoteServe, uiHandlers } from "@canopy/gateway/api";
import { tempDir } from "@canopy/testing";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import { BffSession } from "../../apps/web/src/lib/server/bff-state.ts";
import { linkedComputers } from "./support/computers.ts";
import { eventually } from "./support/gateway.ts";
import { startSqliteTestGateway } from "./support/gateway-sqlite.ts";

test("WatchOverview delivers a linked snapshot with more rows than the overview queue", async () => {
  const directory = tempDir("canopy-linked-overview-");
  const cleanups: (() => Promise<void>)[] = [];

  const gateway = async (name: string) => {
    const key = randomBytes(32);
    const value = await startSqliteTestGateway(join(directory, `${name}.sqlite`), key, { role: "desktop" });
    cleanups.push(value.close);

    return { ...value, key };
  };

  const root = crypto.randomUUID();

  const rows = Array.from({ length: 330 }, (_, index) =>
    create(ui.ThreadSchema, {
      id: index === 0 ? root : crypto.randomUUID(),
      kind: index ? ui.ThreadKind.SIDE : ui.ThreadKind.MAIN,
      parentThreadId: index ? root : "",
      title: `Fixture thread ${index}`,
      status: index > 100 ? "archived" : "idle",
    }),
  );

  const marker = create(ui.ThreadSchema, { id: crypto.randomUUID(), title: "After the snapshot", status: "idle" });

  try {
    const observer = await gateway("observer");
    const home = await gateway("home");

    const link = (value: typeof home, serve = remoteServe(uiHandlers(value.core), value.core)) => {
      const peer = linkedComputers({
        store: new ComputerStore(value.runtime, value.userId, value.key),
        host: "127.0.0.1",
        capabilities: ["presence", "unlink", REMOTE_THREADS],
        serve,
      });

      value.core.computers = peer;
      cleanups.push(() => peer.close());

      return peer;
    };

    const la = link(observer);
    const serve = remoteServe(uiHandlers(home.core), home.core);

    const lb = link(home, async function* (method, request, signal, linkContext) {
      if (method.name !== "WatchOverview") {
        yield* serve(method, request, signal, linkContext);

        return;
      }

      yield create(ui.OverviewUpdateSchema, { change: { case: "mobileSnapshot", value: { threads: rows } } });
      yield create(ui.OverviewUpdateSchema, { change: { case: "thread", value: marker } });
    });

    await la.start();
    await lb.start();
    const invitation = await la.createPairing();
    await lb.pair(la.addresses[0]!, invitation.code);
    const node = lb.hello().nodeId;
    expect(await eventually(async () => la.reachable().includes(node), Boolean)).toBe(true);

    const expected = rows.map((row) => qualifyId(row.id, node));
    const markerId = qualifyId(marker.id, node);
    const delivered: string[] = [];
    let snapshots = 0;
    let reachedMarker = false;

    for await (const { change } of observer.api.watchOverview({}, { signal: AbortSignal.timeout(6000) })) {
      if (change.case === "computerSnapshot" && change.value.nodeId === node) {
        expect(change.value.threads.map((row) => row.id)).toEqual(expected);
        expect(delivered).toEqual([]);
        snapshots++;
      }

      if (change.case !== "thread" || change.value.nodeId !== node) continue;

      if (change.value.id === markerId) {
        reachedMarker = true;
        break;
      }

      delivered.push(change.value.id);
    }

    expect(reachedMarker).toBe(true);
    expect(snapshots).toBe(1);
    expect(delivered).toEqual(expected);

    const bff = new BffSession(observer.api);

    try {
      let bffReachedMarker = false;

      for await (const event of bff.subscribe([], "", AbortSignal.timeout(6000))) {
        if (event.kind !== "overview") continue;
        const { change } = event.update;

        if (change.case === "thread" && change.value.id === markerId) {
          bffReachedMarker = true;
          break;
        }
      }

      expect(bffReachedMarker).toBe(true);
      expect((await bff.overview.threads()).threads.map((row) => row.id)).toEqual(
        expect.arrayContaining([...expected, markerId]),
      );
    } finally {
      bff.close();
    }
  } finally {
    for (const close of cleanups.reverse()) await close();
  }
}, 20_000);
