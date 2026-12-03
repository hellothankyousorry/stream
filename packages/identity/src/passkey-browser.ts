/**
 * Browser implementation of the passkey ceremony.
 *
 * Exported from `@stream/identity/browser` so that importing the package from a
 * node process (server, tests, CLI) never pulls `navigator.credentials` code in.
 */
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import type { PasskeyCeremony } from './passkey.js';

export function createBrowserPasskeyCeremony(): PasskeyCeremony {
  return {
    register: (options) => startRegistration({ optionsJSON: options }),
    authenticate: (options) => startAuthentication({ optionsJSON: options }),
  };
}

/** True when the browser can perform a WebAuthn ceremony at all. */
export function passkeysAvailable(): boolean {
  return typeof globalThis.PublicKeyCredential !== 'undefined';
}
