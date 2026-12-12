'use strict';

// The monitor remains connected to its original output. This silent side
// branch copies 20 ms stereo blocks into the replay buffer only when armed.
class ReplayInput extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frames = Math.round(sampleRate / 50);
    this.samples = new Int16Array(this.frames * 2);
    this.offset = 0;
    this.first = 0;
  }

  process([channels]) {
    if (!channels?.length) return true;
    const [left, right = left] = channels;
    for (let i = 0; i < left.length; ++i) {
      if (!this.offset) this.first = currentFrame + i;
      this.samples[this.offset++] = Math.max(-32768, Math.min(32767, left[i] * 32768));
      this.samples[this.offset++] = Math.max(-32768, Math.min(32767, right[i] * 32768));
      if (this.offset === this.samples.length) {
        const pcm = this.samples;
        this.port.postMessage({ pcm, time: this.first / sampleRate, rate: sampleRate }, [pcm.buffer]);
        this.samples = new Int16Array(this.frames * 2);
        this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor('scph-replay-input', ReplayInput);
