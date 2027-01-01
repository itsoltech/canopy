import { create } from "@bufbuild/protobuf";
import { MentionKind, MentionSchema, ui, type Mention } from "@canopy/contracts";
import { DEFAULT_ATTACHMENT_LIMITS, extensionOf, formatSize, type AttachmentLimits } from "@canopy/domain";
import { isHeicAttachment } from "@canopy/domain/attachment-preview";
import { decode } from "#lib/shared/wire.ts";
import { uploadFailure } from "./upload-failure.ts";

/**
 * The files a message is about to carry (docs/ui-api.md, "Załączniki"). Each file uploads as soon as it is added
 * (POST api/attachments, with progress), so sending only names the uploaded ids. The checks here (size, count,
 * total, programs) only save a round trip and say why at once; the gateway decides (it types files by content).
 *
 * In a composer with a text field each file is a badge in the text (docs/ui-api.md, "Załączniki w tekście"): the
 * badge is an ATTACHMENT mention named by the file's `key`. `place` follows the badges the text holds: a file whose
 * badge is gone stays here, out of the message, so Undo can bring the badge and the file back together. Without
 * `placing` (a composer with no badges) every file goes.
 */

export type DraftStatus = "uploading" | "ready" | "failed";

export interface DraftFile {
  readonly key: string;
  readonly name: string;
  readonly size: number;
  /** The browser says it is an image: a local preview while it uploads. */
  readonly image: boolean;
  readonly video?: boolean;
  /** Local image preview, revoked when the upload finishes or the draft is cleared. */
  readonly localUrl: string | undefined;
  /** Read directly for the decoder while uploading. Desktop only allows HTTP fetches to its own origin. */
  readonly localHeic?: File | undefined;
  status: DraftStatus;
  /** 0..1 while uploading. */
  progress: number;
  error: string | undefined;
  /** What the gateway made of it. */
  attachment: ui.Attachment | undefined;
  contextScope?: string | undefined;
}

/** Native programs: refused by the gateway anyway, said here before the upload. */
const PROGRAMS: ReadonlySet<string> = new Set([
  "exe",
  "dll",
  "msi",
  "com",
  "scr",
  "sys",
  "so",
  "dylib",
  "app",
  "msix",
  "appx",
]);

export function limitsOf(limits: ui.AttachmentLimits | undefined): AttachmentLimits {
  if (!limits || limits.maxFileBytes === 0n) return DEFAULT_ATTACHMENT_LIMITS;

  return {
    maxFileBytes: Number(limits.maxFileBytes),
    maxMessageBytes: Number(limits.maxMessageBytes),
    maxFiles: limits.maxFiles,
  };
}

// Drafts outlive their composers. Capture only the shared settings, never the component scope.
export function draftLimits(settings: { readonly attachmentLimits: ui.AttachmentLimits | undefined } | undefined) {
  return () => limitsOf(settings?.attachmentLimits);
}

export class AttachmentDraft {
  files = $state<DraftFile[]>([]);
  /** Keys of the files with a badge in the text; undefined: the composer has no badges, every file goes. */
  placed = $state<ReadonlySet<string> | undefined>(undefined);
  /** Why the last added files were not taken (shown until the next change). */
  notice = $state<string | undefined>(undefined);
  readonly #limits: () => AttachmentLimits;
  readonly #uploads = new Map<string, XMLHttpRequest>();
  // Only for explicit retries while the failed badge remains in the editor. Never persisted with a draft.
  readonly #retryFiles = new Map<string, File>();

  constructor(
    limits: () => AttachmentLimits = () => DEFAULT_ATTACHMENT_LIMITS,
    readonly options: { botId?: string; imagesOnly?: boolean; onUploaded?: () => void } = {},
  ) {
    this.#limits = limits;
  }

  /** The files that go with the message (with their badge, in a composer that places them). */
  get attached(): DraftFile[] {
    const placed = this.placed;

    return placed ? this.files.filter((f) => placed.has(f.key)) : this.files;
  }

  get uploading(): boolean {
    return this.attached.some((f) => f.status === "uploading");
  }

  get failed(): boolean {
    return this.attached.some((f) => f.status === "failed");
  }

  /** Ids to send: every file uploaded, none failed or still on its way. */
  get ids(): string[] {
    return this.attached.flatMap((f) => (f.attachment ? [f.attachment.id] : []));
  }

  get ready(): boolean {
    return this.attached.length > 0 && !this.uploading && !this.failed;
  }

  file(key: string): DraftFile | undefined {
    return this.files.find((f) => f.key === key);
  }

  /** Accept a context file prepared by the gateway through the same draft and limits as uploads. */
  accept(attachment: ui.Attachment, contextScope?: string): DraftFile {
    const limits = this.#limits();

    if (
      this.attached.length >= limits.maxFiles ||
      Number(attachment.sizeBytes) > limits.maxFileBytes ||
      this.attached.reduce((sum, f) => sum + f.size, 0) + Number(attachment.sizeBytes) > limits.maxMessageBytes
    )
      throw new Error("Remove an attachment before adding this context.");

    if (
      attachment.name.startsWith("github-pr-") &&
      this.attached.filter((f) => f.name.startsWith("github-pr-")).length >= 3
    )
      throw new Error("Attach up to 3 pull request contexts.");

    const file: DraftFile = {
      key: crypto.randomUUID(),
      contextScope,
      name: attachment.name,
      size: Number(attachment.sizeBytes),
      image: false,
      localUrl: undefined,
      status: "ready",
      progress: 1,
      error: undefined,
      attachment,
    };

    this.files = [...this.files, file];

    return file;
  }

  /** The badges the text holds now (keys of ATTACHMENT mentions). */
  place(mentions: readonly Mention[]): void {
    const keys = new Set(mentions.flatMap((m) => (m.kind === MentionKind.ATTACHMENT ? [m.name] : [])));
    const current = this.placed;

    if (current && current.size === keys.size && [...keys].every((k) => current.has(k))) return;
    this.placed = keys;

    for (const key of this.#retryFiles.keys()) {
      if (keys.has(key)) continue;
      this.#retryFiles.delete(key);
      const file = this.file(key);

      if (file) file.error = "Upload interrupted. Remove this file and add it again.";
    }

    // Placing accepted files must leave the rejection of other files in the same drop visible.
    if (current && [...current].some((key) => !keys.has(key))) this.notice = undefined;
  }

  /** The mentions to send: each badge names its uploaded file's id; a badge of a file not here goes. */
  wire(mentions: readonly Mention[]): Mention[] {
    return mentions.flatMap((m) => {
      if (m.kind !== MentionKind.ATTACHMENT) return [m];
      const id = this.file(m.name)?.attachment?.id;

      return id ? [create(MentionSchema, { ...m, name: id })] : [];
    });
  }

  /** Why the message cannot go with its files yet (undefined: it can). */
  get blocker(): string | undefined {
    if (this.uploading) return "Wait for the files to upload.";

    const failed = this.attached.find((file) => file.status === "failed");

    if (failed)
      return this.canRetry(failed)
        ? "Upload interrupted. Open the attachment to retry or remove it."
        : (failed.error ?? "Upload failed. Remove the attachment and add it again.");

    return undefined;
  }

  canRetry(file: DraftFile): boolean {
    return file.status === "failed" && !!this.placed?.has(file.key) && this.#retryFiles.has(file.key);
  }

  retry(key: string) {
    const draft = this.file(key);
    const file = this.#retryFiles.get(key);

    if (!draft || !file || !this.canRetry(draft)) return;
    this.#retryFiles.delete(key);
    draft.status = "uploading";
    draft.progress = 0;
    draft.error = undefined;
    this.#upload(file, draft.name, key);
  }

  /** Takes the files within the limits (says why not for the rest); returns the ones taken. */
  add(list: Iterable<File>): DraftFile[] {
    const limits = this.#limits();
    const problems: string[] = [];
    const added: DraftFile[] = [];
    const existing = this.attached.slice();

    for (const file of list) {
      const name =
        file.name ||
        (file.type.startsWith("image/") ? `pasted-image.${file.type.split("/")[1] ?? "png"}` : "attachment");

      const going = [...existing, ...added];
      const total = going.reduce((sum, f) => sum + f.size, 0) + file.size;

      if (
        this.options.imagesOnly &&
        !/^image\/(png|jpeg|gif|webp)$/.test(file.type) &&
        !(!file.type && /\.(png|jpe?g|gif|webp)$/i.test(name))
      )
        problems.push("Attach a PNG, JPEG, GIF or WebP image.");
      else if (going.length >= limits.maxFiles)
        problems.push(
          `You can attach up to ${limits.maxFiles} ${limits.maxFiles === 1 ? "file" : "files"}. Send the rest separately.`,
        );
      else if (file.size === 0) problems.push("The file is empty. Choose a file with content.");
      else if (file.size > limits.maxFileBytes)
        problems.push(`The file is ${formatSize(file.size)}. Choose one up to ${formatSize(limits.maxFileBytes)}.`);
      else if (total > limits.maxMessageBytes)
        problems.push(`The files exceed ${formatSize(limits.maxMessageBytes)}. Send them in separate messages.`);
      else if (PROGRAMS.has(extensionOf(name))) problems.push("Canopy blocks programs. Choose a different file.");
      else {
        added.push(this.#start(file, name));
        continue;
      }
    }

    this.notice = problems.length > 0 ? [...new Set(problems)].join(" ") : undefined;

    return added;
  }

  /** After sending: the files went with the message (the chat shows them from now on). */
  clear(): void {
    for (const file of this.files) if (file.localUrl) URL.revokeObjectURL(file.localUrl);

    this.files = [];

    for (const upload of this.#uploads.values()) upload.abort();
    this.#uploads.clear();
    this.#retryFiles.clear();
    this.notice = undefined;
  }

  #finishUpload(key: string) {
    this.#uploads.delete(key);
    const index = this.files.findIndex((file) => file.key === key);
    const draft = this.files[index];

    if (!draft?.localUrl) return draft;
    URL.revokeObjectURL(draft.localUrl);
    // Keep the badge for Undo. Replace the proxy so its original target cannot retain the HEIC file.
    this.files = this.files.with(index, { ...draft, localUrl: undefined, localHeic: undefined });

    return this.files[index];
  }

  #start(file: File, name: string): DraftFile {
    const key = crypto.randomUUID();

    const heic =
      isHeicAttachment(file.type) ||
      ((!file.type || file.type === "application/octet-stream") && /\.hei[cf]$/i.test(name));

    const image = heic || /^image\/(png|jpeg|gif|webp)$/.test(file.type);

    // What the badge needs at once (the reactive copy in `files` follows the upload).
    const added: DraftFile = {
      key,
      name,
      size: file.size,
      image,
      video: /^video\/(mp4|webm|quicktime)$/.test(file.type),
      localUrl: image ? URL.createObjectURL(file) : undefined,
      localHeic: heic ? file : undefined,
      status: "uploading",
      progress: 0,
      error: undefined,
      attachment: undefined,
    };

    this.files.push(added);
    this.#upload(file, name, key);

    return added;
  }

  #upload(file: File, name: string, key: string) {
    const request = new XMLHttpRequest();
    this.#uploads.set(key, request);
    request.open("POST", "/api/attachments");
    request.setRequestHeader("x-file-name", encodeURIComponent(name));

    if (this.options.botId) request.setRequestHeader("x-bot-id", this.options.botId);
    request.setRequestHeader("x-requested-with", "canopy");
    request.setRequestHeader("content-type", "application/octet-stream");
    request.responseType = "json";
    request.upload.onprogress = (event) => {
      const draft = this.file(key);

      if (draft && event.lengthComputable) draft.progress = event.loaded / event.total;
    };

    const failed = () => {
      const draft = this.#finishUpload(key);

      if (!draft) return;
      const failure = uploadFailure(request.status, request.response);

      if (failure.retryable && this.placed?.has(key)) this.#retryFiles.set(key, file);
      draft.status = "failed";
      draft.error = failure.message;
    };

    request.onload = () => {
      if (request.status < 200 || request.status >= 300) return failed();
      let attachment: ui.Attachment;

      try {
        attachment = decode(ui.AttachmentSchema, request.response);
      } catch {
        return failed();
      }

      if (!attachment.id) return failed();
      const draft = this.#finishUpload(key);

      if (!draft) return;
      draft.attachment = attachment;
      draft.progress = 1;
      draft.status = "ready";
      this.options.onUploaded?.();
    };

    request.onabort = failed;
    request.ontimeout = failed;
    request.onerror = failed;
    request.send(file);
  }
}

/** Files from a drop or paste (images pasted from the clipboard, e.g. screenshots, come as files too). */
export function filesOf(data: DataTransfer | null): File[] {
  if (!data) return [];

  if (data.files.length > 0) return [...data.files];

  return [...data.items].flatMap((item) =>
    item.kind === "file" ? [item.getAsFile()].filter((f): f is File => f !== null) : [],
  );
}
