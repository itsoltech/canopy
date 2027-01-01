import { Code, ConnectError } from "@connectrpc/connect";
import { error } from "@sveltejs/kit";
import { createCreativeEditPost } from "#lib/server/creative-edit.ts";
import { failWith, gateway } from "#lib/server/gateway.ts";

export const POST = createCreativeEditPost(async (input, options) => {
  try {
    return await gateway().creativeEdit(input, options);
  } catch (cause) {
    if (cause instanceof ConnectError) {
      if (cause.code === Code.Aborted)
        error(412, "The preview or its source changed. Reload the latest version before editing.");

      if (cause.code === Code.Unimplemented)
        error(426, "Update Canopy on the gateway and the thread’s computer to edit this preview.");

      if (cause.code === Code.DeadlineExceeded)
        error(504, "The edit request timed out. Check the preview and source files before retrying.");
    }

    failWith(cause);
  }
});
