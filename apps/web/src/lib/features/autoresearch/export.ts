import type { ResearchRun } from "@canopy/domain/autoresearch";
import { reportFileName, type runSettings } from "@canopy/ui/autoresearch";
import { reportParts, researchDocuments } from "@canopy/ui/autoresearch-client";
import { request } from "./api.ts";
import { documentZip } from "./document-zip.ts";

export type ExportFormat = "report" | "documents";

type FilePicker = Window & {
  showSaveFilePicker?: (options: { suggestedName: string }) => Promise<FileSystemFileHandle>;
};

export async function exportRun(
  run: ResearchRun,
  settings: ReturnType<typeof runSettings>,
  format: ExportFormat,
  signal: AbortSignal,
) {
  const documents = format === "documents";
  const name = reportFileName(run);
  const suggestedName = documents ? name.replace(/\.md$/, ".zip") : name;
  const picker: FilePicker = window;

  const parts = documents
    ? documentZip(researchDocuments(request, run, settings, signal), signal)
    : reportParts(request, run, settings, signal);

  if (picker.showSaveFilePicker) {
    let file: FileSystemFileHandle;

    try {
      file = await picker.showSaveFilePicker({ suggestedName });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      throw error;
    }

    signal.throwIfAborted();
    const writer = await file.createWritable();

    try {
      for await (const part of parts) {
        signal.throwIfAborted();
        await writer.write(part);
      }

      signal.throwIfAborted();
      await writer.close();
    } catch (error) {
      await writer.abort();
      throw error;
    }

    return;
  }

  // Browsers without direct file access need a complete Blob to start the download.
  const encoder = new TextEncoder();

  const body = new ReadableStream<Uint8Array<ArrayBuffer>>({
    async pull(controller) {
      const part = await parts.next();
      signal.throwIfAborted();

      if (part.done) controller.close();
      else controller.enqueue(part.value instanceof Uint8Array ? part.value : encoder.encode(part.value));
    },
    async cancel() {
      await parts.return(undefined);
    },
  });

  const type = documents ? "application/zip" : "text/markdown;charset=utf-8";
  const file = await new Response(body, { headers: { "Content-Type": type } }).blob();
  signal.throwIfAborted();
  const url = URL.createObjectURL(file);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = suggestedName;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
