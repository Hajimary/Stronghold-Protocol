// AudioWorklet scope. Leave the output silent — never monitor the local microphone.
import { frameEncoder } from './codec.js';

class TeamMicrophone extends globalThis.AudioWorkletProcessor {
  constructor() {
    super();
    this.encode = frameEncoder(globalThis.sampleRate, bytes => this.port.postMessage(bytes, [bytes.buffer]));
  }

  process(inputs) {
    if (inputs[0]?.[0]) this.encode(inputs[0][0]);
    return true;
  }
}
globalThis.registerProcessor('team-microphone', TeamMicrophone);
