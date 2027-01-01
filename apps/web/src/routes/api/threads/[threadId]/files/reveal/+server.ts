import { error, json } from "@sveltejs/kit";
import { bffTarget } from "@canopy/domain/bff-target";
import { Schema } from "effect";
import { readBody } from "#lib/server/body.ts";
import { desktopBffMode } from "#lib/server/desktop-origin.ts";
import { callDomains } from "#lib/server/gateway.ts";
import type { RequestHandler } from "./$types";

const Body = Schema.Struct({
  path: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096)),
  itemId: Schema.optional(Schema.String.check(Schema.isMaxLength(256))),
});

/** The renderer names only a file. The remote control session stays inside this desktop's controller. */
export const POST: RequestHandler = async ({ params, request }) => {
  const target = bffTarget()?.target;
  const sessionId = target?.mode === "remote" ? target.control.id : "";

  if (!desktopBffMode() || (target?.mode !== "local" && !sessionId))
    error(403, "Reveal files from the Canopy desktop app on this computer.");
  const { path, itemId } = await readBody(request, Body);

  if (target !== bffTarget()?.target) error(409, "The desktop gateway changed. Reload the thread and try again.");
  const file = { threadId: params.threadId, path, itemId };
  const options = { timeoutMs: 35_000 };

  await callDomains(({ threads }) =>
    sessionId
      ? threads.revealDesktopThreadFile({ ...file, sessionId }, options)
      : threads.revealThreadFile(file, options),
  );

  return json({});
};
