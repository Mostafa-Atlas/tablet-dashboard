/* global AudioWorkletProcessor, registerProcessor */
class VoiceDuplex extends AudioWorkletProcessor {
  constructor({ processorOptions = {} }) {
    super();
    this.capture = processorOptions.capture !== false;
    this.driftVoiceLevels = processorOptions.driftVoiceLevels === true;
    this.maxPlaybackFrames = processorOptions.maxPlaybackFrames ?? 16;
    this.samples = new Int16Array(1920);
    this.offset = 0;
    this.play = [];
    this.playOffset = 0;
    this.port.onmessage = ({ data }) => {
      if (!(data instanceof ArrayBuffer) || data.byteLength !== 3840) return;
      if (this.play.length >= this.maxPlaybackFrames) {
        this.play.shift();
        this.playOffset = 0;
      }
      this.play.push(new Int16Array(data));
    };
  }

  process(inputs, outputs) {
    const input = inputs[0]?.[0];
    const output = outputs[0]?.[0];
    if (this.capture && input) {
      for (const sample of input) {
        this.samples[this.offset++] = Math.max(-32768, Math.min(32767, sample * 32768));
        if (this.offset === this.samples.length) {
          this.port.postMessage(this.samples.buffer, [this.samples.buffer]);
          this.samples = new Int16Array(1920);
          this.offset = 0;
        }
      }
    }
    if (output) {
      for (let i = 0; i < output.length && this.play.length; i++) {
        const frame = this.play[0];
        if (this.driftVoiceLevels && !this.playOffset) {
          let power = 0;
          for (let j = 0; j < frame.length; j++) power += frame[j] * frame[j];
          this.port.postMessage({ type: 'drift-play-level', rms: Math.sqrt(power / frame.length) / 32768 });
        }
        output[i] = frame[this.playOffset++] / 32768;
        if (this.playOffset === frame.length) {
          this.play.shift();
          this.playOffset = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('voice-duplex', VoiceDuplex);
