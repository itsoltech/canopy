import { create, isMessage, ScalarType, type DescMessage, type Message } from "@bufbuild/protobuf";
import { reflect } from "@bufbuild/protobuf/reflect";
import { ui } from "@canopy/contracts";
import { splitId } from "@canopy/domain/computers";
import { Code, ConnectError, type Interceptor, type Transport } from "@connectrpc/connect";

/** Routing ids only; request contents never enter diagnostics. Separate pools prevent peer actions or subscriptions consuming local unary slots. */
export function targetsLinkedComputer(desc: DescMessage, message: Message): boolean {
  const record = reflect(desc, message);

  for (const field of desc.fields) {
    const id = field.name === "id" || field.name.endsWith("_id") || field.name.endsWith("_ids");

    if (id && field.fieldKind === "scalar" && field.scalar === ScalarType.STRING) {
      const value = record.get(field);

      if (value && (field.name === "node_id" || splitId(value).node)) return true;
    } else if (id && field.fieldKind === "list" && field.listKind === "scalar" && field.scalar === ScalarType.STRING) {
      for (const value of record.get(field)) if (splitId(String(value)).node) return true;
    } else if (
      field.fieldKind === "message" &&
      record.isSet(field) &&
      targetsLinkedComputer(field.message, record.get(field).message)
    )
      return true;
  }

  return false;
}

// Connect adds this header after merging call options. Skip a second compression pass on
// archives, encoded media and gzip members, but keep compression for text and raw models.
const fileEncoding: Interceptor = (next) => (request) => {
  if (!request.stream && isMessage(request.message, ui.ThreadFileRequestSchema)) {
    const { path, downloadRange } = request.message;

    if (
      downloadRange?.acceptGzip ||
      /\.(zip|gz|bz2|xz|zst|7z|rar|3mf|png|jpe?g|webp|avif|mp4|mov|webm|mp3|m4a|ogg|flac)$/i.test(path)
    )
      request.header.delete("grpc-accept-encoding");
  }

  return next(request);
};

export function isolatedGatewayTransport(factory: (interceptors: Interceptor[]) => Transport): Transport {
  function pools(interceptors: Interceptor[] = []) {
    const local = factory([...interceptors]);
    const linked = factory([...interceptors]);

    return (remote: boolean) => (remote ? linked : local);
  }

  const actions = pools();
  const subscriptions = pools();
  // Keep frames off the sync connection and leave a stream slot for ACKs and input
  // even when a long-lived watch occupies the last slot on its connection.
  const previews = pools();
  const previewControls = pools();
  // Keep the HTTP/2 connection window and stream slots available for interactive RPCs.
  const files = pools([fileEncoding]);

  const unary: Transport["unary"] = (...args) => {
    const message = create(args[0].input, args[4]);

    if (
      isMessage(message, ui.AckAgentPreviewRequestSchema) ||
      isMessage(message, ui.SendAgentPreviewInputRequestSchema)
    )
      return previewControls(Boolean(splitId(message.threadId).node)).unary(...args);

    const remote = targetsLinkedComputer(args[0].input, message);

    if (isMessage(message, ui.ThreadFileRequestSchema) && message.downloadRange) return files(remote).unary(...args);

    return actions(remote).unary(...args);
  };

  const stream: Transport["stream"] = async (...args) => {
    // GatewayService server streams have one request. Inspect it before choosing an HTTP/2 pool.
    const input = args[4][Symbol.asyncIterator]();
    const first = await input.next();

    if (first.done) throw new ConnectError("Missing stream request", Code.InvalidArgument);

    const message = create(args[0].input, first.value);

    const pool = isMessage(message, ui.WatchAgentPreviewRequestSchema)
      ? previews(Boolean(splitId(message.botId || message.threadId).node))
      : subscriptions(targetsLinkedComputer(args[0].input, message));

    async function* messages() {
      try {
        yield first.value;

        for (;;) {
          const next = await input.next();

          if (next.done) return;
          yield next.value;
        }
      } finally {
        await input.return?.();
      }
    }

    try {
      return await pool.stream(args[0], args[1], args[2], args[3], messages(), args[5]);
    } catch (error) {
      await input.return?.();
      throw error;
    }
  };

  return { unary, stream };
}
