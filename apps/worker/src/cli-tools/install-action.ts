import type { MessageInitShape } from "@bufbuild/protobuf";
import type { CliToolSchema } from "@canopy/contracts";

export type ToolEntry = Omit<MessageInitShape<typeof CliToolSchema>, "$typeName">;

/** A local recipe admitted for one tool and one installer resource. */
export interface InstallAction {
  readonly label: string;
  readonly previousVersion: string;
  readonly resource: string;
  run(onLines: (lines: readonly string[]) => void): Promise<void>;
}

export class CliRefused extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
