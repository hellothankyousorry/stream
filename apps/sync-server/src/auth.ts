/**
 * Passkey (WebAuthn) authentication for the service.
 *
 * Verification is delegated to `@simplewebauthn/server`; Stream does not parse
 * CBOR, check COSE keys or validate signature counters itself. What is specific
 * to Stream is only the wiring: which account a credential belongs to, what
 * "logged in" means (an opaque bearer token whose hash is stored), and how a
 * device registration is authorised by an account session.
 *
 * A passkey proves *account* identity. It is deliberately not used to derive any
 * encryption key: see docs/SECURITY.md §2 for why.
 */
import { newId } from '@stream/core';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type {
  AuthenticationResponseJSON,
  AuthenticatorTransport,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { hashToken, issueToken, type ServiceDb } from './db.js';

export interface PasskeyConfig {
  rpId: string;
  rpName: string;
  origin: string;
  sessionTtlMs?: number;
  challengeTtlMs?: number;
}

interface PendingChallenge {
  challenge: string;
  accountId: string;
  userName: string;
  kind: 'registration' | 'authentication';
  expiresAt: number;
}

export class PasskeyError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 401 | 404 = 400,
  ) {
    super(message);
    this.name = 'PasskeyError';
  }
}

export interface AuthService {
  beginRegistration(userName: string): Promise<{
    challengeId: string;
    options: PublicKeyCredentialCreationOptionsJSON;
  }>;
  finishRegistration(input: {
    challengeId: string;
    response: RegistrationResponseJSON;
  }): Promise<{ accountId: string; token: string }>;
  beginAuthentication(accountId: string): Promise<{
    challengeId: string;
    options: PublicKeyCredentialRequestOptionsJSON;
  }>;
  finishAuthentication(input: {
    challengeId: string;
    response: AuthenticationResponseJSON;
  }): Promise<{ accountId: string; token: string }>;
  /** Resolves a bearer token to an account, or null when it is unknown/expired. */
  resolveSession(token: string): string | null;
}

/**
 * Credential public keys are stored as base64url text so the schema stays
 * readable and `node:sqlite` never has to bind a BLOB.
 */
function encodeKey(key: Uint8Array): string {
  return Buffer.from(key).toString('base64url');
}

function decodeKey(value: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(Buffer.from(value, 'base64url'));
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return new Uint8Array(copy);
}

/**
 * Turns a library rejection into a client error.
 *
 * `@simplewebauthn/server` throws plain `Error`s for a wrong origin, a replayed
 * challenge, a bad signature and so on. Those are 400s, not 500s: mapping them
 * to 500 would hide a phishing attempt in the operator log and tell the caller
 * nothing. The message is passed through because it names the failing check and
 * contains no secret material.
 */
async function verifyOrReject<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    const message = error instanceof Error ? error.message : 'passkey verification failed';
    throw new PasskeyError(message, 400);
  }
}

const DEFAULT_SESSION_TTL = 30 * 24 * 60 * 60 * 1000;
const DEFAULT_CHALLENGE_TTL = 5 * 60 * 1000;

export function createAuthService(db: ServiceDb, config: PasskeyConfig): AuthService {
  const sessionTtl = config.sessionTtlMs ?? DEFAULT_SESSION_TTL;
  const challengeTtl = config.challengeTtlMs ?? DEFAULT_CHALLENGE_TTL;
  // Challenges live in memory: they are single-use, short lived, and a restart
  // invalidating an in-flight login is acceptable. Nothing durable depends on them.
  const pending = new Map<string, PendingChallenge>();

  function store(challenge: PendingChallenge): string {
    const challengeId = newId();
    pending.set(challengeId, challenge);
    return challengeId;
  }

  function take(challengeId: string, kind: PendingChallenge['kind']): PendingChallenge {
    const entry = pending.get(challengeId);
    if (!entry) throw new PasskeyError('unknown or already used challenge', 400);
    pending.delete(challengeId);
    if (entry.kind !== kind) throw new PasskeyError('challenge was issued for another flow');
    if (entry.expiresAt <= db.nowMs()) throw new PasskeyError('challenge expired');
    return entry;
  }

  return {
    async beginRegistration(userName) {
      const trimmed = userName.trim();
      if (trimmed.length < 3) throw new PasskeyError('user name must be at least 3 characters');
      if (db.getAccountByUserHandle(trimmed)) {
        throw new PasskeyError('an account with this name already exists', 400);
      }

      const accountId = newId();
      const options = await generateRegistrationOptions({
        rpName: config.rpName,
        rpID: config.rpId,
        userName: trimmed,
        userDisplayName: trimmed,
        userID: new TextEncoder().encode(accountId),
        attestationType: 'none',
        authenticatorSelection: {
          residentKey: 'preferred',
          userVerification: 'preferred',
        },
      });

      const challengeId = store({
        challenge: options.challenge,
        accountId,
        userName: trimmed,
        kind: 'registration',
        expiresAt: db.nowMs() + challengeTtl,
      });
      return { challengeId, options };
    },

    async finishRegistration({ challengeId, response }) {
      const entry = take(challengeId, 'registration');
      const verification = await verifyOrReject(() =>
        verifyRegistrationResponse({
          response,
          expectedChallenge: entry.challenge,
          expectedOrigin: config.origin,
          expectedRPID: config.rpId,
          requireUserVerification: false,
        }),
      );

      if (!verification.verified || !verification.registrationInfo) {
        throw new PasskeyError('passkey registration could not be verified', 400);
      }

      const info = verification.registrationInfo;
      const account = db.createAccount({
        id: entry.accountId,
        userHandle: entry.userName,
        rpId: config.rpId,
      });
      db.createCredential({
        id: info.credential.id,
        accountId: account.id,
        publicKey: encodeKey(info.credential.publicKey),
        counter: info.credential.counter,
        transports: response.response.transports ?? [],
        deviceType: info.credentialDeviceType,
        backedUp: info.credentialBackedUp,
      });

      const token = issueToken();
      db.createSession(token, account.id, sessionTtl);
      return { accountId: account.id, token: token.token };
    },

    async beginAuthentication(accountId) {
      const account = db.getAccount(accountId);
      if (!account) throw new PasskeyError('unknown account', 404);
      const credentials = db.listCredentials(account.id);
      if (credentials.length === 0) throw new PasskeyError('account has no passkeys', 404);

      const options = await generateAuthenticationOptions({
        rpID: config.rpId,
        allowCredentials: credentials.map((credential) => ({ id: credential.id })),
        userVerification: 'preferred',
      });

      const challengeId = store({
        challenge: options.challenge,
        accountId: account.id,
        userName: account.user_handle,
        kind: 'authentication',
        expiresAt: db.nowMs() + challengeTtl,
      });
      return { challengeId, options };
    },

    async finishAuthentication({ challengeId, response }) {
      const entry = take(challengeId, 'authentication');
      const credential = db.getCredential(response.id);
      if (!credential || credential.account_id !== entry.accountId) {
        throw new PasskeyError('credential does not belong to this account', 401);
      }

      const verification = await verifyOrReject(() =>
        verifyAuthenticationResponse({
          response,
          expectedChallenge: entry.challenge,
          expectedOrigin: config.origin,
          expectedRPID: config.rpId,
          requireUserVerification: false,
          credential: {
            id: credential.id,
            publicKey: decodeKey(credential.public_key),
            counter: credential.counter,
            transports: JSON.parse(credential.transports) as AuthenticatorTransport[],
          },
        }),
      );

      if (!verification.verified) {
        throw new PasskeyError('passkey assertion could not be verified', 401);
      }

      db.touchCredential(credential.id, verification.authenticationInfo.newCounter);
      const token = issueToken();
      db.createSession(token, entry.accountId, sessionTtl);
      return { accountId: entry.accountId, token: token.token };
    },

    resolveSession(token) {
      const session = db.getSession(hashToken(token));
      return session?.account_id ?? null;
    },
  };
}
