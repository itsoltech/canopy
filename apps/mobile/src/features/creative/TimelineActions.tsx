import { createContext, useContext } from "react";
import type { TimelineView } from "@canopy/domain/timeline-view";
import { isCreativePath } from "@canopy/domain/creative-preview";
import { validExactThreadFilePath } from "@canopy/domain/thread-files";
import type { WorkspaceFile } from "@canopy/domain/workspace-file";
import { Button } from "../../ui/Button";

export type Entry = { view: TimelineView; id?: string };

type Actions = {
  requests: ReadonlyMap<string, Entry>;
  latest: Entry | undefined;
  open: (item: Entry) => void;
};

export const Creative = createContext<Actions | undefined>(undefined);
export const useThreadCreative = () => useContext(Creative);

export function TimelineRequestAction({ itemId }: { itemId: string }) {
  const context = useThreadCreative();
  const entry = context?.requests.get(itemId);

  if (!entry || !context) return null;

  return <Button title="Open timeline" icon="play" size="sm" onPress={() => context.open(entry)} />;
}

export function FileTimelineAction({ document }: { document: WorkspaceFile }) {
  const context = useThreadCreative();
  const file = document.file;

  if (!context || !file || file.binary || !isCreativePath(document.path)) return null;
  const path = document.exactPath ? document.target.path : "./" + file.relativePath.replaceAll("\\", "/");

  if (!validExactThreadFilePath(path)) return null;

  return (
    <Button
      title="Open timeline"
      icon="play"
      size="sm"
      disabled={document.dirty || document.busy}
      onPress={() => context.open({ view: { path } })}
    />
  );
}
