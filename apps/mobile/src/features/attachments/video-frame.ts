import type { VideoSize } from "expo-video";

/** The decoded poster includes the phone's rotation. The track can report the encoded axes instead. */
export function videoFrame(bounds: VideoSize, track: VideoSize | undefined, posterRatio: number | undefined) {
  const source = track && track.width > 0 && track.height > 0 ? track : undefined;
  const ratio = posterRatio ?? (source ? source.width / source.height : 16 / 9);
  const longest = source ? Math.max(source.width, source.height) : Infinity;
  const limitWidth = Math.min(bounds.width, 672, longest);
  const limitHeight = Math.min(bounds.height, 576, longest);

  // Four touch targets and the seek bar must fit even when the picture is very narrow or short.
  return {
    width: Math.min(bounds.width, Math.max(196, Math.min(limitWidth, limitHeight * ratio))),
    height: Math.min(bounds.height, Math.max(98, Math.min(limitHeight, limitWidth / ratio))),
  };
}
