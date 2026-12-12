export interface AudioAnalysis {
  peaks: Float32Array;
}

/** Combine absolute peaks across channels so opposite stereo phases cannot cancel. */
export async function analyzeRecording(
  recording: { numberOfChannels: number; getChannelData(index: number): Float32Array },
  signal?: AbortSignal,
): Promise<AudioAnalysis> {
  const first = recording.getChannelData(0);
  const peaks = new Float32Array(Math.min(first.length, 2048));
  let previous = Date.now();

  for (let channel = 0; channel < recording.numberOfChannels; channel++) {
    const samples = channel ? recording.getChannelData(channel) : first;
    let cursor = 0;

    for (let i = 0; i < peaks.length; i++) {
      signal?.throwIfAborted();
      const end = Math.floor(((i + 1) * samples.length) / peaks.length);
      let peak = peaks[i]!;

      for (; cursor < end; cursor++) peak = Math.max(peak, Math.abs(samples[cursor]!));
      peaks[i] = peak;

      if (Date.now() - previous >= 9) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        previous = Date.now();
      }
    }
  }

  return { peaks };
}
