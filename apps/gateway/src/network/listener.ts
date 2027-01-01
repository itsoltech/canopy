import * as http2 from "node:http2";
import type { Socket } from "node:net";
import type { AddressInfo } from "node:net";
import type { TLSSocket } from "node:tls";
import { configureHttp2Session, HTTP2_RECEIVE_WINDOW_BYTES } from "@canopy/transport";
import { watchSession } from "./session-liveness.ts";

export type Handler = (request: http2.Http2ServerRequest, response: http2.Http2ServerResponse) => void | Promise<void>;

export type Listener = {
  host: string;
  port: number;
  enforceAccess: (graceMs?: number) => void;
  close: (graceMs?: number) => Promise<void>;
};

/** How often an idle peer must answer an HTTP/2 PING, and how long it has to answer. */
export type Liveness = { intervalMs: number; timeoutMs: number };

const LIVENESS: Liveness = { intervalMs: 20_000, timeoutMs: 60_000 };

function rejectConnection(socket: Socket, accepts: ((socket: Socket) => boolean) | undefined) {
  if (accepts?.(socket) !== false) return false;
  socket.destroy();

  return true;
}

async function serveRequest(handler: Handler, request: http2.Http2ServerRequest, response: http2.Http2ServerResponse) {
  try {
    await handler(request, response);
  } catch {
    if (response.destroyed || response.writableEnded) return;

    if (response.headersSent) response.destroy();
    else {
      response.writeHead(500);
      response.end();
    }
  }
}

/** One TLS port for phones and linked computers. TLS proves this computer's pinned certificate to
 * both; a linked computer also presents its own certificate, so `route` sends it to the link service,
 * everything else to the device services (or nowhere). HTTP/2 and HTTP/1.1 are both accepted. */
export async function openListener(options: {
  host: string;
  port: number;
  identity: { certificate: string; privateKey: string };
  route: (socket: TLSSocket) => Handler | undefined;
  accepts?: (socket: Socket) => boolean;
  liveness?: Liveness;
  log?: (message: string) => void;
}): Promise<Listener> {
  const server = http2.createSecureServer(
    {
      cert: options.identity.certificate,
      key: options.identity.privateKey,
      // Linked computers insist on TLS 1.3 themselves; older phones may still need 1.2.
      minVersion: "TLSv1.2",
      allowHTTP1: true,
      // A client certificate is optional: phones have none, a new computer pairs with a new one.
      requestCert: true,
      rejectUnauthorized: false,
      handshakeTimeout: 15_000,
      settings: { maxConcurrentStreams: 16, initialWindowSize: HTTP2_RECEIVE_WINDOW_BYTES },
    },
    (request, response) => {
      // SAFETY: a secure server only creates requests on TLS sockets.
      const socket = request.socket as TLSSocket;
      const handler = options.accepts?.(socket) === false ? undefined : options.route(socket);

      if (handler) return void serveRequest(handler, request, response);
      response.writeHead(403);
      response.end();
    },
  );

  const sockets = new Set<Socket>();
  const secureSockets = new Set<TLSSocket>();
  const sessions = new Set<http2.ServerHttp2Session>();
  const retiring = new Map<http2.ServerHttp2Session, () => void>();
  let sequence = 0;

  const log = (id: number, message: string) =>
    options.log?.(
      `network access: at=${new Date().toISOString()} listener_port=${options.port} session=${id} ${message}`,
    );

  // Include unfinished TLS handshakes in shutdown; they may now wait longer for a waking VPN.
  server.prependListener("connection", (socket: Socket) => {
    if (rejectConnection(socket, options.accepts)) return;

    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  server.on("session", (session) => {
    configureHttp2Session(session);
    sessions.add(session);
    const id = ++sequence;
    retiring.set(
      session,
      watchSession(session, {
        ...(options.liveness ?? LIVENESS),
        log: (message) => log(id, message),
      }),
    );
    session.once("close", () => {
      sessions.delete(session);
      retiring.delete(session);
    });
  });
  server.on("secureConnection", (socket: TLSSocket) => {
    if (rejectConnection(socket, options.accepts)) return;

    secureSockets.add(socket);
    socket.once("close", () => secureSockets.delete(socket));
    const id = ++sequence;
    const started = Date.now();

    if (socket.alpnProtocol !== "h2") {
      log(id, `connected tls=established protocol=${socket.alpnProtocol || "unnegotiated"} pin_check=client_side`);
      socket.once("close", () =>
        log(id, `closed reason=${closing ? "listener_shutdown" : "peer_closed"} duration_ms=${Date.now() - started}`),
      );
    }

    // HTTP/1.1 has no PING; the system's keepalive ends a connection whose peer is gone.
    socket.setKeepAlive(true, LIVENESS.intervalMs);
  });
  // Pinned clients probe each route with a bare handshake and drop it, and a race drops its losers mid-handshake:
  // the server only sees ECONNRESET. Log real TLS failures, by their error code only.
  server.on("tlsClientError", (error: NodeJS.ErrnoException) => {
    if (error.code !== "ECONNRESET") log(0, `tls_handshake_failed code=${error.code ?? "unknown"}`);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, options.host, () => {
      server.off("error", reject);
      resolve();
    });
  });

  let closing: Promise<void> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let enforcement: ReturnType<typeof setTimeout> | undefined;

  const enforceAccess = () => {
    enforcement = undefined;

    for (const socket of secureSockets) rejectConnection(socket, options.accepts);
  };

  const destroy = () => {
    clearTimeout(timer);

    for (const socket of sockets) socket.destroy();
  };

  return {
    host: options.host,
    // SAFETY: listen completed on a TCP host/port, so address() is an AddressInfo.
    port: (server.address() as AddressInfo).port,
    enforceAccess: (graceMs = 0) => {
      if (graceMs > 0) {
        clearTimeout(enforcement);
        enforcement = setTimeout(enforceAccess, graceMs);
      } else if (!enforcement) enforceAccess();
    },
    close: (graceMs = 0) => {
      closing ??= new Promise<void>((resolve) => {
        server.close(() => {
          clearTimeout(timer);
          clearTimeout(enforcement);
          resolve();
        });

        // GOAWAY keeps existing RPCs/streams alive while new connections use the new port.
        for (const session of sessions) {
          retiring.get(session)?.();
          session.close();
        }
      });

      if (graceMs > 0) timer ??= setTimeout(destroy, graceMs);
      else destroy();

      return closing;
    },
  };
}

/** Listen on every interface: IPv6 with IPv4 mapped when the system has IPv6, IPv4 only otherwise. */
export async function openEverywhere(options: Omit<Parameters<typeof openListener>[0], "host">) {
  try {
    return await openListener({ ...options, host: "::" });
  } catch (error) {
    const code = error instanceof Error ? errorCode(error) : "";

    if (code !== "EAFNOSUPPORT" && code !== "EADDRNOTAVAIL") throw error;

    return openListener({ ...options, host: "0.0.0.0" });
  }
}

const CODES = [
  "EADDRINUSE",
  "EACCES",
  "EPERM",
  "EAFNOSUPPORT",
  "EADDRNOTAVAIL",
  "EHOSTUNREACH",
  "ENETUNREACH",
] as const;

export type SystemCode = (typeof CODES)[number] | "";

/** The system error code of a failed listen or connect, read where the error is caught. */
export function errorCode(error: Error | undefined): SystemCode {
  return CODES.find((code) => error && "code" in error && error.code === code) ?? "";
}

/** What the user can do when the port can't be opened. */
export function listenError(code: SystemCode, port: number) {
  if (code === "EADDRINUSE") return `Port ${port} is already used by another app. Choose another port.`;

  if (code === "EACCES" || code === "EPERM")
    return `This computer doesn't allow Canopy to use port ${port}. Choose a port above 1024.`;

  return `Canopy couldn't open port ${port}. Choose another port or try again.`;
}
