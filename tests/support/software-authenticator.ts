/**
 * A spec-conformant software authenticator for tests.
 *
 * Why this exists: the passkey path must be exercised against *the real
 * verification library*, not against a mocked verifier. This class performs the
 * WebAuthn ceremonies a browser would perform — it builds `clientDataJSON`,
 * authenticator data with the correct flags, a CBOR attestation object with
 * `fmt: "none"`, a COSE ES256 public key and a DER signature over
 * `authData || SHA256(clientDataJSON)` — and hands the result to
 * `@simplewebauthn/server`, which verifies it exactly as it would in production.
 *
 * What it is *not*: a browser. It does not implement a real authenticator
 * (no user presence UI, no resident-key storage, no attestation). The test
 * report says so explicitly rather than claiming an end-to-end browser ceremony.
 */
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { encodeCBOR } from '@levischuck/tiny-cbor';
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';

const b64url = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');

interface StoredCredential {
  id: string;
  privateKey: KeyObject;
  publicKeyX: Uint8Array;
  publicKeyY: Uint8Array;
  signCount: number;
}

/** Flags: user present (0x01) + user verified (0x04) [+ attested data (0x40)]. */
const FLAG_UP = 0x01;
const FLAG_UV = 0x04;
const FLAG_AT = 0x40;

export class SoftwareAuthenticator {
  private readonly credentials = new Map<string, StoredCredential>();

  constructor(
    private readonly rpId: string,
    /** Mutable so a test can forge an assertion for a foreign origin. */
    public origin: string,
  ) {}

  get credentialIds(): string[] {
    return [...this.credentials.keys()];
  }

  async register(
    options: PublicKeyCredentialCreationOptionsJSON,
  ): Promise<RegistrationResponseJSON> {
    const credentialId = randomBytes(32);
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const jwk = publicKey.export({ format: 'jwk' }) as { x: string; y: string };

    const credential: StoredCredential = {
      id: b64url(credentialId),
      privateKey,
      publicKeyX: Buffer.from(jwk.x, 'base64url'),
      publicKeyY: Buffer.from(jwk.y, 'base64url'),
      signCount: 0,
    };
    this.credentials.set(credential.id, credential);

    const clientDataJSON = JSON.stringify({
      type: 'webauthn.create',
      challenge: options.challenge,
      origin: this.origin,
      crossOrigin: false,
    });

    const coseKey = encodeCBOR(
      new Map<string | number, unknown>([
        [1, 2], // kty: EC2
        [3, -7], // alg: ES256
        [-1, 1], // crv: P-256
        [-2, credential.publicKeyX],
        [-3, credential.publicKeyY],
      ]) as never,
    );

    const flags = FLAG_UP | FLAG_UV | FLAG_AT;
    const authData = Buffer.concat([
      createHash('sha256').update(this.rpId).digest(),
      Buffer.from([flags]),
      u32(0),
      Buffer.alloc(16, 0), // AAGUID: "no attestation"
      u16(credentialId.length),
      Buffer.from(credentialId),
      Buffer.from(coseKey),
    ]);

    const attestationObject = encodeCBOR(
      new Map<string | number, unknown>([
        ['fmt', 'none'],
        ['attStmt', new Map()],
        ['authData', new Uint8Array(authData)],
      ]) as never,
    );

    return {
      id: credential.id,
      rawId: credential.id,
      response: {
        clientDataJSON: b64url(Buffer.from(clientDataJSON, 'utf8')),
        attestationObject: b64url(attestationObject),
        transports: ['internal'],
      },
      clientExtensionResults: {},
      type: 'public-key',
      authenticatorAttachment: 'platform',
    };
  }

  async authenticate(
    options: PublicKeyCredentialRequestOptionsJSON,
  ): Promise<AuthenticationResponseJSON> {
    const allowed = options.allowCredentials ?? [];
    const requested = allowed.length > 0 ? allowed[0]?.id : undefined;
    const credential =
      (requested ? this.credentials.get(requested) : undefined) ??
      [...this.credentials.values()][0];
    if (!credential) throw new Error('software authenticator has no credential');

    credential.signCount += 1;

    const clientDataJSON = JSON.stringify({
      type: 'webauthn.get',
      challenge: options.challenge,
      origin: this.origin,
      crossOrigin: false,
    });
    const clientDataHash = createHash('sha256').update(clientDataJSON).digest();

    const authData = Buffer.concat([
      createHash('sha256').update(this.rpId).digest(),
      Buffer.from([FLAG_UP | FLAG_UV]),
      u32(credential.signCount),
    ]);

    const signature = sign(
      'sha256',
      Buffer.concat([authData, clientDataHash]),
      credential.privateKey,
    );

    return {
      id: credential.id,
      rawId: credential.id,
      response: {
        clientDataJSON: b64url(Buffer.from(clientDataJSON, 'utf8')),
        authenticatorData: b64url(authData),
        signature: b64url(signature),
      },
      clientExtensionResults: {},
      type: 'public-key',
      authenticatorAttachment: 'platform',
    };
  }
}

function u32(value: number): Buffer {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32BE(value, 0);
  return buffer;
}

function u16(value: number): Buffer {
  const buffer = Buffer.alloc(2);
  buffer.writeUInt16BE(value, 0);
  return buffer;
}
