/**
 * Account recovery.
 *
 * The master key is 256 bits of randomness. The recovery phrase is a BIP-39
 * encoding of *those same 32 bytes*, not a passphrase stretched into a key: the
 * phrase is a human-transcribable representation of the key, so restoring it is
 * exact and lossless. Because the input is 256 bits of entropy there is nothing
 * to brute-force, which is why no PBKDF stretching is applied here (BIP-39's own
 * checksum catches transcription mistakes).
 *
 * BIP-39 wordlists and checksum logic come from `@scure/bip39`; Stream does not
 * ship its own wordlist.
 */
import { entropyToMnemonic, mnemonicToEntropy, validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { CryptoError, KEY_BYTES } from './sodium.js';
import { randomBytes } from './keys.js';

export interface RecoveryPhrase {
  mnemonic: string;
  masterKey: Uint8Array;
}

export async function createRecoveryPhrase(): Promise<RecoveryPhrase> {
  const masterKey = await randomBytes(KEY_BYTES);
  return { mnemonic: entropyToMnemonic(masterKey, wordlist), masterKey };
}

/** Lowercases and collapses whitespace so pasted phrases are accepted. */
export function normalisePhrase(input: string): string {
  return input.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function isValidPhrase(input: string): boolean {
  return validateMnemonic(normalisePhrase(input), wordlist);
}

export function phraseFromMasterKey(masterKey: Uint8Array): string {
  if (masterKey.length !== KEY_BYTES) {
    throw new CryptoError('master key must be 32 bytes', 'bad-key');
  }
  return entropyToMnemonic(masterKey, wordlist);
}

/** Recovers the master key. Throws {@link CryptoError} on a bad word or checksum. */
export function masterKeyFromPhrase(input: string): Uint8Array {
  const phrase = normalisePhrase(input);
  if (!validateMnemonic(phrase, wordlist)) {
    throw new CryptoError('recovery phrase has an invalid word or checksum', 'bad-input');
  }
  return mnemonicToEntropy(phrase, wordlist);
}
