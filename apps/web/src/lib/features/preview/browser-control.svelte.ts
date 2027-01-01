import { SvelteSet } from "svelte/reactivity";
import { isEntityId } from "@canopy/domain/computers";
import { parseObject } from "#lib/shared/json.ts";

interface ControlRequest {
  threadId: string;
  handoffId: string;
  workerName?: string | undefined;
  onreturned?: () => void;
}

export const localId = (id: string) => isEntityId(id) && !id.includes("~");

export const browserQuestion = (requestJson: string) => parseObject(requestJson)["browser_handoff"] === true;

export function browserSite(address: string) {
  const url = URL.parse(address);

  if (url?.protocol === "https:" || url?.protocol === "http:") return url.origin;

  return address === "about:blank" ? "Blank page" : "Site unavailable";
}

// The thread update can remove a question before the stream delivers the final ACK.
// Keep the dialog outside both the composer and the virtualized bot conversation.
class BrowserControl {
  current = $state.raw<ControlRequest>();
  readonly acquired = new SvelteSet<string>();

  // An unconfirmed attempt hides ordinary previews only while the dialog is open.
  // The worker enforces a real lock even if the acquisition event never arrives.
  paused(threadId: string) {
    return this.current?.threadId === threadId || this.acquired.has(threadId);
  }

  start(request: ControlRequest) {
    if (this.current || !localId(request.threadId) || (request.handoffId !== "manual" && !localId(request.handoffId)))
      return;

    this.current = request;
  }

  returned(request: ControlRequest) {
    if (this.current !== request) return;
    this.acquired.delete(request.threadId);
    request.onreturned?.();
  }
}

export const browserControl = new BrowserControl();
