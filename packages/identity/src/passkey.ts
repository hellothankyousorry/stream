/**
 * The passkey ceremony, as a port.
 *
 * Passkeys authenticate *the account*; they do not and cannot unlock the
 * encrypted data, because a WebAuthn assertion never reveals a stable secret
 * the relying party can derive a key from (the PRF extension is not available
 * everywhere yet — see docs/SECURITY.md §2). Keeping the ceremony behind a port
 * makes that separation explicit: the browser adapter is the only thing that
 * touches `navigator.credentials`, and it cannot read any key material.
 */
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialRequestOptionsJSON,
  PublicKeyCredentialCreationOptionsJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/browser';

export interface PasskeyCeremony {
  register(options: PublicKeyCredentialCreationOptionsJSON): Promise<RegistrationResponseJSON>;
  authenticate(options: PublicKeyCredentialRequestOptionsJSON): Promise<AuthenticationResponseJSON>;
}
