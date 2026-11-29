import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";

/**
 * A full thread defaults write. It leaves out the agent roles flag, which only its own patch changes: the gateway
 * keeps the stored flag, so a queued write cannot bring back an older value.
 */
export function threadDefaultsWrite(
  base: MessageInitShape<typeof ui.ThreadDefaultsSchema>,
  patch: Partial<ui.ThreadDefaults> = {},
): ui.ThreadDefaults {
  const write = create(ui.ThreadDefaultsSchema, base);

  Object.assign(write, patch);
  write.agentRolesEnabled = undefined;

  return write;
}
