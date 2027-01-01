import { linkIconHandler } from "#lib/server/link-icon.ts";
import type { RequestHandler } from "./$types";

const icon = linkIconHandler(globalThis.fetch);

export const GET: RequestHandler = ({ request, params }) => icon(request, params.domain);
