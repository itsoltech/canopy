import { randomInt } from "node:crypto";
import { MediaStreamTrack, RTCPeerConnection, RtpHeader, RtpPacket, useOPUS } from "werift";
import { publicIpv4 } from "../network/public-ipv4.ts";

/** Opus is common to Discord and WebRTC. Only the RTP envelope changes here. */
export async function voicePeer(
  signal: AbortSignal,
  onAudio: (opus: Uint8Array) => void,
  onReady: () => void,
  failed: () => void,
) {
  signal.throwIfAborted();

  const peer = new RTCPeerConnection({
    codecs: { audio: [useOPUS({ payloadType: 111, parameters: "minptime=10;useinbandfec=1" })] },
    bundlePolicy: "max-bundle",
    iceServers: [],
    iceUseDefaultStunServer: false,
    iceUseIpv6: false,
    iceUseTcp: false,
    iceFilterCandidatePair: ({ remoteCandidate }) => publicIpv4(remoteCandidate.host),
  });

  const mic = new MediaStreamTrack({ kind: "audio" });
  signal.addEventListener(
    "abort",
    () => {
      mic.stop();
      void peer.close().catch(() => {});
    },
    { once: true },
  );
  peer.connectionStateChange.subscribe((state) => {
    if (signal.aborted) return;

    if (state === "connected") onReady();

    if (state === "failed" || state === "closed" || state === "disconnected") failed();
  });
  peer.onTrack.subscribe((track) => {
    if (track.kind !== "audio") return;
    track.onReceiveRtp.subscribe(({ payload }) => {
      if (!signal.aborted && payload.length) onAudio(payload);
    });
  });
  peer.createDataChannel("oai-events");
  peer.addTrack(mic);
  const offer = await peer.createOffer();
  signal.throwIfAborted();
  await peer.setLocalDescription(offer);
  signal.throwIfAborted();
  let sequence = randomInt(65536);
  let timestamp = randomInt(2 ** 32);

  return {
    sdp: offer.sdp,
    async answer(sdp: string) {
      signal.throwIfAborted();

      // Only public UDP endpoints may receive connectivity checks from the gateway.
      const filtered = sdp.split(/\r?\n/).filter((line) => {
        if (!line.startsWith("a=candidate:")) return true;
        const fields = line.split(/\s+/);

        return fields[2]?.toLowerCase() === "udp" && publicIpv4(fields[4] ?? "");
      });

      if (!filtered.some((line) => line.startsWith("a=candidate:"))) throw new Error("Missing voice endpoint");
      await peer.setRemoteDescription({ sdp: filtered.join("\r\n"), type: "answer" });
    },
    input(opus: Uint8Array) {
      if (signal.aborted || peer.connectionState !== "connected") return;
      const header = new RtpHeader({ sequenceNumber: sequence, timestamp, payloadType: 111 });
      mic.writeRtp(new RtpPacket(header, Buffer.from(opus)));
      sequence = (sequence + 1) & 0xffff;
      timestamp = (timestamp + 960) >>> 0;
    },
  };
}
