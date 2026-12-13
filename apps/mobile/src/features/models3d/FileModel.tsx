import { useMemo, useState } from "react";
import type { WorkspaceFile } from "@canopy/domain/workspace-file";
import { resolveModelView } from "@canopy/domain/model-view";
import type { ui } from "@canopy/contracts";
import { useThreadModels } from "./ThreadModels";
import { ModelPreview } from "./ModelPreview";

export function FileModel({ document, file }: { document: WorkspaceFile; file: ui.ThreadFile }) {
  const models = useThreadModels();
  const { threadId } = document.target;
  const path = document.exactPath ? document.target.path : file.path;
  const draft = document.dirty ? document.draft : undefined;
  const source = useMemo(() => ({ threadId, path, file, draft }), [threadId, path, file, draft]);

  const [plan] = useState(() => {
    const history = models?.history;
    const relative = file.relativePath ? "./" + file.relativePath.replaceAll("\\", "/") : path;
    const index = history?.findLastIndex((item) => item.view.path === relative);

    return history && index !== undefined && index >= 0 ? resolveModelView(history, index).plan : undefined;
  });

  if (models?.viewing) return null;

  return (
    <ModelPreview
      key={JSON.stringify([path, file.modelRevision, file.modifiedMs.toString(), file.sha256, document.draftRevision])}
      source={source}
      command={plan}
    />
  );
}
