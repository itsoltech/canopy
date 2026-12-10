import { fail, type Action } from "@sveltejs/kit";
import { attempt, failed } from "#lib/server/gateway.ts";

const text = (form: FormData, key: string) => String(form.get(key) ?? "").trim();

/**
 * A project page's workspace actions (`?/createWorkspace`, `?/updateWorkspace`, `?/removeWorkspace`). The Projects
 * view uses them, and the former Settings route keeps them for forms that were already open there.
 */
export const workspaceActions = {
  createWorkspace: (async ({ request, params }) => {
    const form = await request.formData();
    const workerId = text(form, "workerId");
    const rootPath = text(form, "rootPath");

    if (!workerId || !rootPath) return fail(400, { action: "workspace", error: "Choose a worker and a directory" });

    const result = await attempt("workspace", (api) =>
      api.createWorkspace({ projectId: params.projectId, workerId, rootPath, label: text(form, "label") }),
    );

    if (failed(result)) return result;

    return { action: "workspace", ok: true };
  }) satisfies Action<{ projectId: string }>,
  updateWorkspace: (async ({ request }) => {
    const form = await request.formData();
    const workspaceId = text(form, "workspaceId");
    const rootPath = text(form, "rootPath");

    if (!workspaceId || !rootPath) return fail(400, { action: "workspace", error: "Choose a directory" });
    const result = await attempt("workspace", (api) => api.updateWorkspace({ workspaceId, rootPath }));

    if (failed(result)) return result;

    return { action: "workspace", ok: true };
  }) satisfies Action<{ projectId: string }>,
  removeWorkspace: (async ({ request }) => {
    const form = await request.formData();
    const workspaceId = text(form, "workspaceId");

    if (!workspaceId) return fail(400, { action: "workspace", error: "Choose a workspace" });
    const result = await attempt("workspace", (api) => api.removeWorkspace({ workspaceId }));

    if (failed(result)) return result;

    return { action: "workspace", ok: true };
  }) satisfies Action<{ projectId: string }>,
};
