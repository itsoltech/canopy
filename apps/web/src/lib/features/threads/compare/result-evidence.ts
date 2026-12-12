import { ItemStatus, type Item, type ui } from "@canopy/contracts";
import { redactCredentials } from "@canopy/domain/failures";
import { basename } from "@canopy/domain/humanize";
import type { Answer } from "./results.ts";

type Link = Answer["evidence"][number];

export function own(row: ui.Turn | ui.TimelineItem) {
  return !row.inherited && !row.fromThreadId;
}

// Keep arguments, commands, outputs, diffs and URLs in the source transcript.
function evidence(item: Item): Link | undefined {
  const { itemId, content, status } = item;
  const link = (label: string, kind: Link["kind"] = "evidence"): Link => ({ itemId, kind, label });

  if (status === ItemStatus.FAILED && content.case === "commandExecution") return link("Failed command");

  if (status !== ItemStatus.COMPLETED) return;

  switch (content.case) {
    case "fileChange": {
      const names = content.value.changes.map((file) => basename(file.path)).filter(Boolean);

      return link(redactCredentials(names.join(", ")).slice(0, 120) || "File changes", "change");
    }

    case "commandExecution": {
      const exit = content.value.exitCode;

      return link(exit === undefined ? "Command" : `Command (exit code ${exit})`);
    }

    case "toolCall": {
      const call = content.value;

      if (call.isError) return;

      if (call.images.length) return link("Tool images");

      if (call.server) return;

      switch (call.name) {
        case "apply_patch":
        case "Write":
        case "Edit":
        case "MultiEdit":
        case "NotebookEdit":
          return link("File changes", "change");
        case "Bash":
        case "exec_command":
        case "shell":
        case "shell_command":
        case "local_shell":
          return link("Command");
        case "exec":
          return link("Script");
        case "web_search":
        case "WebSearch":
          return link("Web search");
        case "WebFetch":
          return link("Web page");
      }

      return;
    }

    case "webSearch":
      return link("Web search");
    case "image":
      return link("Image");
    case "imageGallery":
      return link("Image gallery");
    case "publishedVideo":
      return link("Video");
    case "visual":
      return link("Visual");
    case "advisorConsultation":
      return link("Advisor consultation");
    case "agentBusCall":
      if (content.value.toolName === "show_model" && !content.value.isError) return link("3D preview");
  }
}

export function evidenceFor(items: readonly ui.TimelineItem[], turnId: string): Link[] {
  const links: Link[] = [];

  for (const row of items) {
    if (row.turnId !== turnId || !own(row) || !row.item?.itemId || row.item.parentItemId) continue;
    const link = evidence(row.item);

    if (link) links.push(link);
  }

  return links;
}
