// Each packet is independently decodable. No container headers, recorder or cross-packet state.
// G.711 µ-law quantization at the team's sample rate, not the 8 kHz telephone clock.
import { VOICE_RATE, VOICE_SAMPLES } from '../../../shared/teamVoice.js';

function encode(x) {
  const pcm = Math.min(32635, Math.round(Math.abs(x) * 32768)) + 132;
  const exponent = 24 - Math.clz32(pcm);
  return ((exponent << 4) | ((pcm >> (exponent + 3)) & 15)) ^ (x < 0 ? 127 : 255);
}

const samples = Float32Array.from({ length: 256 }, (_, index) => {
  const code = index ^ 255;
  const pcm = (((code & 15) * 8 + 132) << ((code >> 4) & 7)) - 132;
  return (code & 128 ? -pcm : pcm) / 32768;
});

export function decodeVoice(bytes, channel) {
  for (let i = 0; i < VOICE_SAMPLES; i++) channel[i] = samples[bytes.charCodeAt(i)];
}

// Integrate over each output sample, carrying partial samples between rendering quanta (including 44.1 kHz).
export function frameEncoder(inputRate, deliver) {
  let frame = new Uint8Array(VOICE_SAMPLES);
  let index = 0;
  let sum = 0;
  let remaining = inputRate;
  return input => {
    for (let i = 0; i < input.length; i++) {
      let units = VOICE_RATE;
      while (units >= remaining) {
        sum += input[i] * remaining;
        units -= remaining;
        frame[index++] = encode(sum / inputRate);
        if (index === VOICE_SAMPLES) {
          deliver(frame);
          frame = new Uint8Array(VOICE_SAMPLES);
          index = 0;
        }
        remaining = inputRate;
        sum = 0;
      }
      sum += input[i] * units;
      remaining -= units;
    }
  };
}
