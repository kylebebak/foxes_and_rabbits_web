/**
 * Typed-array allocation on SharedArrayBuffer when possible, so worker threads can read and write sim
 * state without copying. Browsers only allow it on cross-origin-isolated pages (COOP/COEP headers).
 */
export const sharedMemory: boolean =
  typeof SharedArrayBuffer !== "undefined" && (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated !== false;

function buffer(bytes: number): ArrayBuffer | SharedArrayBuffer {
  return sharedMemory ? new SharedArrayBuffer(bytes) : new ArrayBuffer(bytes);
}

export const f32 = (n: number): Float32Array => new Float32Array(buffer(n * 4));
export const i32 = (n: number): Int32Array => new Int32Array(buffer(n * 4));
export const u8 = (n: number): Uint8Array => new Uint8Array(buffer(n));
