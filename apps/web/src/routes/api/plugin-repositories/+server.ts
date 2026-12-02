import { pluginRepositoryPost } from "#lib/server/plugin-repositories.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = ({ request, url }) => pluginRepositoryPost(request, url);
