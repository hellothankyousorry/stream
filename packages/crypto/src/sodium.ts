/**
 * The single entry point to libsodium.
 *
 * Stream does not implement any cryptographic primitive itself: every operation
 * below is a named, documented libsodium function. This module exists so that
 *
 *  - the WASM/emscripten initialisation happens once, before any call,
 *  - call sites cannot accidentally pick a different primitive or parameter set,
 *  - swapping the provider (e.g. to WebCrypto or a Rust binding) touches one file.
 *
 * See docs/SECURITY.md for the threat model and docs/adr/0011-e2ee-envelope.md for
 * why these primitives were chosen.
 */
import sodium from 'libsodium-wrappers-sumo';

let initialised: Promise<void> | null = null;

/**
 * libsodium needs an async initialisation step (its asm.js/WASM backend is
 * loaded lazily). Every public function in this package calls this first, so
 * callers never have to think about ordering.
 */
export function initialise(): Promise<void> {
  initialised ??= sodium.ready;
  return initialised;
}

export { sodium };

/** Re-exported constants so call sites do not hardcode byte lengths. */
export const KEY_BYTES = 32;
export const NONCE_BYTES = 24;
export const PUBLIC_KEY_BYTES = 32;
export const SECRET_KEY_BYTES = 32;
/** Bytes prefixed to a sealed box by libsodium (ephemeral public key). */
export const SEAL_OVERHEAD_BYTES = 48;
/** Poly1305 tag length appended by the AEAD construction. */
export const AEAD_TAG_BYTES = 16;

export class CryptoError extends Error {
  constructor(
    message: string,
    readonly code: 'not-ready' | 'bad-key' | 'decrypt-failed' | 'bad-input',
  ) {
    super(message);
    this.name = 'CryptoError';
  }
}
