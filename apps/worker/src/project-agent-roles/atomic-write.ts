import { closeSync, fsyncSync, writeFileSync } from "node:fs";
import type { SkillDirectory } from "../agent-environment/skill-directory.ts";
import { exactLocation } from "../files/file-mutation.ts";
import { stageFile } from "../files/staged-file.ts";
import { descriptorPath } from "../images/descriptor-path.ts";
import { CommandError } from "../runtime/host-types.ts";

const writeFailed = () =>
  new CommandError(
    "ROLE_WRITE_FAILED",
    "Could not save the role. Check the checkout's permissions and try again.",
    false,
  );

export function checkRoleLocation(directory: SkillDirectory): void {
  // Windows pins the entire path with no delete or reparse sharing.
  if (directory.fd === undefined || exactLocation(descriptorPath(directory.fd), directory.path)) return;

  throw new CommandError("ROLE_CHECKOUT_CHANGED", "The checkout changed. Refresh the role list and try again.", true);
}

export function writeRoleFile(
  directory: SkillDirectory,
  name: string,
  bytes: Buffer,
  replace: boolean,
  verify: () => void,
): void {
  const temp = `.canopy-role-${crypto.randomUUID()}.tmp`;
  checkRoleLocation(directory);
  const staged = stageFile(directory, temp, name, replace, writeFailed);

  try {
    try {
      writeFileSync(staged.fd, bytes);
      fsyncSync(staged.fd);
    } finally {
      closeSync(staged.fd);
    }

    verify();
    checkRoleLocation(directory);
    staged.publish();
  } catch (error) {
    try {
      staged.discard();
    } catch {
      // Preserve the original write or validation failure.
    }

    throw error;
  }
}
