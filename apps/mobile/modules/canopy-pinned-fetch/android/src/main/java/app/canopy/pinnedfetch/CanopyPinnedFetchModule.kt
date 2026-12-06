package app.canopy.pinnedfetch

import android.util.Base64
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.IOException
import java.net.InetSocketAddress
import java.net.Socket
import java.security.MessageDigest
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.ReentrantReadWriteLock
import kotlin.concurrent.read
import kotlin.concurrent.write
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocket
import javax.net.ssl.X509TrustManager
import okhttp3.Call
import okhttp3.Callback
import okhttp3.ConnectionPool
import okhttp3.Dispatcher
import okhttp3.Headers.Companion.toHeaders
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response

private fun fingerprint(certificate: X509Certificate) =
  MessageDigest.getInstance("SHA-256").digest(certificate.encoded).joinToString("") { "%02x".format(it) }

private fun matches(fingerprint: String, pin: String) = pin.length == 64 && fingerprint == pin

/** Trust only the pinned certificate of the paired computer: system roots and host names are replaced
 * by the exact SHA-256 pin obtained while pairing. */
private class PinTrust(private val pin: String) : X509TrustManager {
  override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) = throw CertificateException()

  override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) {
    if (chain.isEmpty() || !matches(fingerprint(chain[0]), pin)) throw CertificateException("pin")
  }

  override fun getAcceptedIssuers() = arrayOf<X509Certificate>()
}

private fun context(pin: String): Pair<SSLContext, PinTrust> {
  val trust = PinTrust(pin)
  val context = SSLContext.getInstance("TLS")
  context.init(null, arrayOf(trust), null)
  return context to trust
}

/** The exception class and its root cause (`SSLHandshakeException / CertPathValidatorException`):
 * enough to diagnose, never an address. */
private fun code(error: Throwable): String {
  var root = error
  while (root.cause != null && root.cause !== root) root = root.cause!!
  val name = error.javaClass.simpleName
  return if (root === error) name else "$name / ${root.javaClass.simpleName}"
}

private fun pinFailure(error: Throwable?): Boolean {
  var cause = error
  while (cause != null) {
    if (cause is CertificateException) return true
    cause = cause.cause
  }
  return false
}

class CanopyPinnedFetchModule : Module() {
  private data class Clients(val unary: OkHttpClient, val streaming: OkHttpClient)

  // Read lock allows concurrent stream/RPC bridge emissions; write lock forms an exclusive OnDestroy/reset boundary.
  private val lifecycle = ReentrantReadWriteLock()
  @Volatile private var destroyed = false
  private val calls = ConcurrentHashMap<String, Call>()
  private val clients = ConcurrentHashMap<String, Clients>()
  private val probeSockets = ConcurrentHashMap<String, Socket>()
  // onResponse reads until EOF, so every quiet watch occupies a dispatcher slot. Keep the two
  // budgets separate: watches must never queue sends, stops or snapshot requests behind themselves.
  // Share these dispatchers across pins and resets so new pools cannot multiply the concurrency.
  private val unaryDispatcher = Dispatcher().apply {
    maxRequests = 16
    maxRequestsPerHost = 8
  }
  private val streamingDispatcher = Dispatcher().apply {
    maxRequests = 32
    maxRequestsPerHost = 32
  }
  private val base by lazy {
    OkHttpClient.Builder()
      .connectTimeout(15, TimeUnit.SECONDS)
      // Overview and thread streams stay open and may be quiet for a long time.
      .readTimeout(0, TimeUnit.MILLISECONDS)
      .writeTimeout(30, TimeUnit.SECONDS)
      .followRedirects(false)
      .followSslRedirects(false)
      .retryOnConnectionFailure(false)
      // Without it a connection that died while the app was in the background (NAT, Wi-Fi change) keeps
      // streams and new requests waiting forever, since a quiet stream has no read timeout.
      // OkHttp uses this interval as its pong deadline too. A waking VPN/radio can take more than 15 s.
      .pingInterval(60, TimeUnit.SECONDS)
      .build()
  }

  /** Probes block on connect and handshake. Expo runs every module's AsyncFunction on one shared thread, so
   * they run here instead: in parallel, and without delaying requests or other modules. */
  private val probes = Executors.newCachedThreadPool { task -> Thread(task, "canopy-probe").apply { isDaemon = true } }

  /** Separate pools per pin and request kind, with the same certificate verification for both. */
  private fun client(pin: String, streaming: Boolean): OkHttpClient {
    val pair = clients.computeIfAbsent(pin) {
      val (context, trust) = context(pin)
      val unary = base.newBuilder()
        .dispatcher(unaryDispatcher)
        .connectionPool(ConnectionPool())
        .sslSocketFactory(context.socketFactory, trust)
        // The exact certificate pin is stronger than a host name check (addresses change, names are optional).
        .hostnameVerifier { _, _ -> true }
        .build()
      val streaming = unary.newBuilder()
        .dispatcher(streamingDispatcher)
        .connectionPool(ConnectionPool())
        .build()
      Clients(unary, streaming)
    }
    return if (streaming) pair.streaming else pair.unary
  }

  /** Expo posts OnDestroy before clearing its registry. Serialize teardown against concurrent bridge access. */
  private fun emit(name: String, body: Map<String, Any?>): Boolean = lifecycle.read {
    if (destroyed) false else {
      sendEvent(name, body)
      true
    }
  }

  private fun evictClients() {
    clients.values.forEach {
      it.unary.connectionPool.evictAll()
      it.streaming.connectionPool.evictAll()
    }
    clients.clear()
  }

  private fun destroy() {
    lifecycle.write {
      if (destroyed) return
      destroyed = true
    }
    // Dispatcher cancels queued calls before running ones can release slots and promote them.
    unaryDispatcher.cancelAll()
    streamingDispatcher.cancelAll()
    calls.values.forEach { it.cancel() }
    calls.clear()
    probeSockets.values.forEach {
      try { it.close() } catch (_: IOException) { /* The bridge is gone; continue closing the other sockets. */ }
    }
    probeSockets.clear()
    probes.shutdownNow()
    evictClients()
    // Do not await network threads on Expo's lifecycle thread. Canceled callbacks drain normally;
    // shutdownNow could discard dispatched calls before their terminal callbacks release resources.
    unaryDispatcher.executorService.shutdown()
    streamingDispatcher.executorService.shutdown()
  }

  private fun release(id: String, call: Call, pool: ConnectionPool) {
    calls.remove(id, call)
    // A callback may own an old pool from before reset(). Its canceled connection becomes idle only
    // after the response closes, so the eviction during OnDestroy alone would miss it.
    if (destroyed) pool.evictAll()
  }

  override fun definition() = ModuleDefinition {
    Name("CanopyPinnedFetch")
    Events("onResponse", "onData", "onEnd", "onError")
    OnDestroy { destroy() }

    AsyncFunction("start") { id: String, url: String, method: String, headers: Map<String, String>, body: ByteArray?, pin: String ->
      lifecycle.read {
        check(!destroyed) { "Pinned transport is destroyed" }
        if (!url.startsWith("https://")) throw IllegalArgumentException("Only HTTPS addresses are allowed")
        val type = headers.entries.firstOrNull { it.key.equals("content-type", true) }?.value?.toMediaTypeOrNull()
        val request = Request.Builder()
          .url(url)
          .headers(headers.toHeaders())
          .method(method, if (method == "GET" || method == "HEAD") null else (body ?: ByteArray(0)).toRequestBody(type))
          .build()
        // Connect identifies streaming in the request media type, before a response can be queued.
        // Unary uses application/proto or application/json; parameters and header case are parsed above.
        val streaming = type?.type == "application" && type.subtype in setOf("connect+proto", "connect+json")
        val client = client(pin.lowercase(), streaming)
        val call = client.newCall(request)
        calls[id] = call
        call.enqueue(callback(id, client.connectionPool))
      }
    }

    Function("cancel") { id: String -> calls.remove(id)?.cancel() }

    // New requests open new connections; running ones keep their original pool.
    Function("reset") {
      // evictAll() only removes idle connections. A shared pool can still reuse an active, half-open h2
      // connection, so discard the clients and give future requests a separate pool instead.
      lifecycle.write { if (!destroyed) evictClients() }
    }

    // A TLS handshake only: is this route the paired computer, and how fast? Nothing is sent.
    AsyncFunction("probe") { host: String, port: Int, pin: String, timeoutMs: Int, id: String, promise: Promise ->
      lifecycle.read {
        check(!destroyed) { "Pinned transport is destroyed" }
        val raw = Socket()
        probeSockets[id] = raw
        probes.execute {
          try { probe(host, port, pin.lowercase(), timeoutMs, raw, promise) }
          finally { probeSockets.remove(id, raw) }
        }
      }
    }

    Function("cancelProbe") { id: String -> probeSockets.remove(id)?.close() }
  }

  private fun probe(host: String, port: Int, pin: String, timeoutMs: Int, raw: Socket, promise: Promise) {
    val started = System.nanoTime()
    val result = try {
      val (context, _) = context(pin)
      raw.use {
        raw.connect(InetSocketAddress(host, port), timeoutMs)
        raw.soTimeout = timeoutMs
        (context.socketFactory.createSocket(raw, host, port, false) as SSLSocket).use { tls ->
          tls.startHandshake()
          val leaf = tls.session.peerCertificates.firstOrNull() as? X509Certificate
          mapOf(
            "ok" to true,
            "fingerprint" to (leaf?.let(::fingerprint) ?: ""),
            "latencyMs" to ((System.nanoTime() - started) / 1_000_000).toInt(),
          )
        }
      }
    } catch (error: Exception) {
      // Off the module thread nothing rejects the promise for us: report failures to a live bridge.
      mapOf("ok" to false, "kind" to if (pinFailure(error)) "pin" else "connect", "code" to code(error))
    }
    lifecycle.read { if (!destroyed) promise.resolve(result) }
  }

  private fun callback(id: String, pool: ConnectionPool) = object : Callback {
    override fun onFailure(call: Call, e: IOException) {
      try {
        // connect: the computer's app never answered, another route may work.
        emit(
          "onError",
          mapOf("id" to id, "kind" to if (pinFailure(e)) "pin" else "connect", "message" to (e.message ?: ""), "code" to code(e)),
        )
      } finally { release(id, call, pool) }
    }

    override fun onResponse(call: Call, response: Response) {
      try {
        val leaf = response.handshake?.peerCertificates?.firstOrNull() as? X509Certificate
        val headers = response.headers.names().associate { it.lowercase() to response.headers.values(it).joinToString(", ") }
        if (!emit(
          "onResponse",
          mapOf("id" to id, "status" to response.code, "headers" to headers, "fingerprint" to (leaf?.let(::fingerprint) ?: "")),
        )) return
        response.body?.byteStream()?.use { stream ->
          val buffer = ByteArray(16 * 1024)
          while (true) {
            val read = stream.read(buffer)
            if (read < 0) break
            if (read > 0 && !emit("onData", mapOf("id" to id, "data" to Base64.encodeToString(buffer, 0, read, Base64.NO_WRAP)))) return
          }
        }
        emit("onEnd", mapOf("id" to id))
      } catch (e: IOException) {
        emit("onError", mapOf("id" to id, "kind" to "io", "message" to (e.message ?: ""), "code" to code(e)))
      } finally {
        response.close()
        release(id, call, pool)
      }
    }
  }
}
