import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import type { ArchivedFilter, ArchivedPageState } from "@canopy/client-state/archived-threads";

const pageSchema = ui.ListArchivedThreadsResponseSchema;
const blockSize = 8;
const sliceMs = 4;

// UTF-8 needs at least one byte per UTF-16 code unit. These fields alone can rule out a
// large tree before we encode thousands of rows. The actual byte limit still applies below.
function minimumBytes(thread: ui.Thread) {
  return (
    thread.id.length +
    thread.parentThreadId.length +
    thread.rootThreadId.length +
    thread.projectId.length +
    thread.workspaceId.length +
    thread.workerId.length +
    thread.title.length +
    thread.cwd.length +
    thread.status.length
  );
}

/** A length-prefixed request followed by a single protobuf response, as in the original cache. */
export async function encodeArchive(
  filter: ArchivedFilter,
  state: ArchivedPageState,
  limit: number,
  current: () => boolean,
) {
  const request = toBinary(
    ui.ListArchivedThreadsRequestSchema,
    create(ui.ListArchivedThreadsRequestSchema, { ...filter, countOnly: !state.loaded }),
  );

  const header = toBinary(
    pageSchema,
    create(pageSchema, {
      totalCount: state.totalCount ?? 0,
      nextPageToken: state.nextPageToken,
    }),
  );

  let size = 4 + request.length + header.length;
  let remaining = limit - size;

  for (const row of state.sideThreads) {
    remaining -= minimumBytes(row);

    if (remaining < 0) return;
  }

  if (size > limit) return;
  const parts = [request, header];
  let start = performance.now();

  // Concatenated protobuf blocks append repeated fields in order. Never persist a partial page.
  for (const field of ["threads", "sideThreads"] as const) {
    const rows = state[field];

    for (let i = 0; i < rows.length; i += blockSize) {
      if (performance.now() - start >= sliceMs) {
        await new Promise<void>((resume) => setTimeout(resume, 1));

        if (!current()) return;
        start = performance.now();
      }

      const block = toBinary(pageSchema, create(pageSchema, { [field]: rows.slice(i, i + blockSize) }));
      size += block.length;

      if (size > limit) return;
      parts.push(block);
    }
  }

  const bytes = new Uint8Array(size);
  new DataView(bytes.buffer).setUint32(0, request.length);
  let offset = 4;

  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }

  return bytes;
}

export function decodeArchive(bytes: Uint8Array) {
  const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);

  if (length > bytes.length - 4) throw new Error("Invalid archived cache");
  const filter = fromBinary(ui.ListArchivedThreadsRequestSchema, bytes.subarray(4, 4 + length));
  const page = fromBinary(ui.ListArchivedThreadsResponseSchema, bytes.subarray(4 + length));

  return {
    filter,
    state: {
      threads: page.threads,
      sideThreads: page.sideThreads,
      nextPageToken: page.nextPageToken,
      totalCount: filter.countOnly ? undefined : page.totalCount,
      loaded: !filter.countOnly,
      loading: false,
      error: "",
    },
  };
}
