import type { ResearchRun } from "@canopy/domain/autoresearch";
import { reportFileName, type runSettings } from "@canopy/ui/autoresearch";
import { reportParts } from "@canopy/ui/autoresearch-client";
import { request } from "./api.ts";

type FilePicker = Window & {
  showSaveFilePicker?: (options: { suggestedName: string }) => Promise<FileSystemFileHandle>;
};

export async function exportReport(run: ResearchRun, settings: ReturnType<typeof runSettings>, signal: AbortSignal) {
  const suggestedName = reportFileName(run);
  const picker: FilePicker = window;
  const parts = reportParts(request, run, settings, signal);

  if (picker.showSaveFilePicker) {
    const file = await picker.showSaveFilePicker({ suggestedName });
    signal.throwIfAborted();
    const writer = await file.createWritable();

    try {
      for await (const part of parts) await writer.write(part);
      signal.throwIfAborted();
      await writer.close();
    } catch (error) {
      await writer.abort();
      throw error;
    }

    return;
  }

  // Browsers without direct file access still consume the report one chunk at a time.
  const stream = new ReadableStream<string>({
    async pull(controller) {
      const part = await parts.next();

      if (part.done) controller.close();
      else controller.enqueue(part.value);
    },
  });

  const body = stream.pipeThrough(new TextEncoderStream(), { signal });
  const file = await new Response(body, { headers: { "Content-Type": "text/markdown;charset=utf-8" } }).blob();
  signal.throwIfAborted();
  const url = URL.createObjectURL(file);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = suggestedName;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
