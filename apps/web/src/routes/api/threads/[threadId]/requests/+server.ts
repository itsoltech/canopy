import { create } from "@bufbuild/protobuf";
import { InteractionKind, ui } from "@canopy/contracts";
import { error, json } from "@sveltejs/kit";
import { call } from "#lib/server/gateway.ts";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

/** Read the first live replacement. Never pass a legacy history snapshot or a parent's requests to the queue. */
export const GET: RequestHandler = async ({ params, request }) => {
  const stop = new AbortController();
  const signal = AbortSignal.any([request.signal, stop.signal]);

  const snapshot = await call(async (api) => {
    try {
      for await (const { change } of api.watchThread(
        { threadId: params.threadId, requestsOnly: true, pageSize: 1 },
        { signal, timeoutMs: 10000 },
      )) {
        if (change.case === "snapshot") return change.value;
      }
    } finally {
      stop.abort();
    }
  });

  if (!snapshot) error(503, "Could not load requests. Try again.");

  if (snapshot.thread) error(426, "Open the thread to review its requests.");

  const interactions = snapshot.interactions.filter(
    (row) => row.threadId === params.threadId && row.status === "pending" && row.routedTo === "human",
  );

  const related = new Set(
    interactions.flatMap((i) => (i.kind === InteractionKind.PERMISSION && i.itemId ? [i.itemId] : [])),
  );

  const items = snapshot.items.filter(({ item }) => item && related.has(item.itemId));

  return json(encode(ui.ThreadSnapshotSchema, create(ui.ThreadSnapshotSchema, { interactions, items })), {
    headers: { "cache-control": "private, no-store" },
  });
};
