import { formatSize, type AttachmentLimits } from "@canopy/domain";
import type { AttachmentRow, StoredAttachment } from "./attachments.ts";

export function attachmentSizeProblem(files: readonly (AttachmentRow | StoredAttachment)[], limits: AttachmentLimits) {
  if (files.filter((file) => /^github-pr-\d+-[a-f0-9]{12}\.md$/.test(file.name)).length > 3)
    return "up to 3 pull request contexts can be attached to one message";
  const total = files.reduce((sum, file) => sum + ("path" in file ? file.sizeBytes : Number(file.size_bytes)), 0);

  if (total > limits.maxMessageBytes)
    return `the attachments are ${formatSize(total)}; a message can carry up to ${formatSize(limits.maxMessageBytes)}`;

  return undefined;
}
