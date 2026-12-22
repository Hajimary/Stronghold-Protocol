// [ASSUMED] Mono µ-law at 12 kHz. One byte per sample, one 50 ms packet per frame.
export const VOICE_RATE = 12000;
export const VOICE_SAMPLES = 600;
export const VOICE_BUFFER_BYTES = 16 * 1024;

// A whole packet is divisible by three, so standard Base64 never needs padding.
export const isVoiceAudio = value => typeof value === 'string'
  && value.length === VOICE_SAMPLES * 4 / 3 && !/[^A-Za-z0-9+/]/.test(value);
