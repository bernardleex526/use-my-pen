/**
 * Client-side End-to-End Encryption (E2EE) vault for BYOK API keys.
 *
 * Wire format is 100% byte-for-byte compatible with Rust `src-tauri/crates/pen_core/src/crypto.rs`:
 * - KDF: PBKDF2-HMAC-SHA256, 210,000 iterations (`DEFAULT_E2EE_ITERATIONS`), 16-byte salt, 256-bit key
 * - Cipher: AES-256-GCM, 12-byte IV, 128-bit auth tag appended to ciphertext, empty AAD
 * - Payload JSON: `{ version: 1, kdf: 'PBKDF2-SHA256', iterations, saltB64, ivB64, ciphertextB64, updatedAt }`
 */

import {
  DEFAULT_E2EE_ITERATIONS,
  type EncryptedVaultPayload,
  type ProviderCredentials,
} from '@/types/domain';

const VAULT_VERSION = 1 as const;
const VAULT_KDF = 'PBKDF2-SHA256' as const;
const MIN_PBKDF2_ITERATIONS = 10_000;
const MAX_PBKDF2_ITERATIONS = 5_000_000;
const SALT_LEN = 16;
const IV_LEN = 12;
const GCM_TAG_LEN = 16;

const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);
}

function getWebCrypto(): Crypto {
  const c = globalThis.crypto;
  if (!c || !c.subtle || typeof c.getRandomValues !== 'function') {
    throw new Error('WebCrypto SubtleCrypto is unavailable in this environment');
  }
  return c;
}

/**
 * Ensures a clean `ArrayBuffer` slice so WebCrypto works consistently across
 * browsers, Tauri WebViews, and Node/jsdom realms.
 */
function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string, fieldName: string): Uint8Array {
  if (
    typeof b64 !== 'string' ||
    b64.length === 0 ||
    b64.length % 4 !== 0 ||
    !BASE64_PATTERN.test(b64)
  ) {
    throw new Error(`Invalid base64 in field \`${fieldName}\``);
  }

  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(b64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }

  try {
    const binary = atob(b64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    throw new Error(`Invalid base64 in field \`${fieldName}\``);
  }
}

async function deriveAesKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
  usages: KeyUsage[],
): Promise<CryptoKey> {
  const cryptoApi = getWebCrypto();
  const encoder = new TextEncoder();
  const keyMaterial = await cryptoApi.subtle.importKey(
    'raw',
    toArrayBuffer(encoder.encode(passphrase)),
    { name: 'PBKDF2' },
    false,
    ['deriveKey'],
  );

  return cryptoApi.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    usages,
  );
}

/**
 * Deterministic WebCrypto helper (exposed for cross-compatibility testing with Rust `pen_core`).
 */
export async function encryptVaultTextWithParams(
  plaintext: string,
  passphrase: string,
  salt: Uint8Array,
  iv: Uint8Array,
  iterations: number = DEFAULT_E2EE_ITERATIONS,
  updatedAt: number = Date.now(),
): Promise<EncryptedVaultPayload> {
  if (!passphrase) {
    throw new Error('Sync passphrase must not be empty');
  }
  if (salt.byteLength < 8) {
    throw new Error(`Invalid salt length: expected at least 8 bytes, got ${salt.byteLength}`);
  }
  if (iv.byteLength !== IV_LEN) {
    throw new Error(`Invalid IV length: expected ${IV_LEN} bytes, got ${iv.byteLength}`);
  }
  if (
    !Number.isInteger(iterations) ||
    iterations < MIN_PBKDF2_ITERATIONS ||
    iterations > MAX_PBKDF2_ITERATIONS
  ) {
    throw new Error(`Invalid PBKDF2 iteration count: ${iterations}`);
  }

  const cryptoApi = getWebCrypto();
  const aesKey = await deriveAesKey(passphrase, salt, iterations, ['encrypt']);
  const plaintextBytes = new TextEncoder().encode(plaintext);

  const encryptedBuffer = await cryptoApi.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(iv),
      tagLength: GCM_TAG_LEN * 8,
    },
    aesKey,
    toArrayBuffer(plaintextBytes),
  );

  return {
    version: VAULT_VERSION,
    kdf: VAULT_KDF,
    iterations,
    saltB64: bytesToBase64(salt),
    ivB64: bytesToBase64(iv),
    ciphertextB64: bytesToBase64(new Uint8Array(encryptedBuffer)),
    updatedAt,
  };
}

/**
 * Decrypts a validated `EncryptedVaultPayload` to its raw UTF-8 JSON plaintext via WebCrypto.
 */
export async function decryptVaultText(
  payload: EncryptedVaultPayload,
  passphrase: string,
): Promise<string> {
  if (!passphrase) {
    throw new Error('Sync passphrase must not be empty');
  }
  if (!payload || typeof payload !== 'object') {
    throw new Error('Invalid encrypted vault payload');
  }
  if (payload.version !== VAULT_VERSION) {
    throw new Error(`Unsupported vault version: ${String(payload.version)}`);
  }
  if (payload.kdf !== VAULT_KDF) {
    throw new Error(`Unsupported vault KDF: ${String(payload.kdf)}`);
  }
  if (
    !Number.isInteger(payload.iterations) ||
    payload.iterations < MIN_PBKDF2_ITERATIONS ||
    payload.iterations > MAX_PBKDF2_ITERATIONS
  ) {
    throw new Error(`Invalid PBKDF2 iteration count: ${String(payload.iterations)}`);
  }

  const salt = base64ToBytes(payload.saltB64, 'saltB64');
  if (salt.byteLength < 8) {
    throw new Error(`Invalid salt length: expected at least 8 bytes, got ${salt.byteLength}`);
  }

  const iv = base64ToBytes(payload.ivB64, 'ivB64');
  if (iv.byteLength !== IV_LEN) {
    throw new Error(`Invalid IV length: expected ${IV_LEN} bytes, got ${iv.byteLength}`);
  }

  const ciphertext = base64ToBytes(payload.ciphertextB64, 'ciphertextB64');
  if (ciphertext.byteLength < GCM_TAG_LEN) {
    throw new Error(`Invalid ciphertext length: must contain at least ${GCM_TAG_LEN}-byte GCM tag`);
  }

  const cryptoApi = getWebCrypto();
  const aesKey = await deriveAesKey(passphrase, salt, payload.iterations, ['decrypt']);

  try {
    const decryptedBuffer = await cryptoApi.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(iv),
        tagLength: GCM_TAG_LEN * 8,
      },
      aesKey,
      toArrayBuffer(ciphertext),
    );
    return new TextDecoder('utf-8', { fatal: true }).decode(decryptedBuffer);
  } catch {
    throw new Error('Decryption failed: wrong passphrase or tampered ciphertext');
  }
}

function parseCredentialsJson(plaintext: string): ProviderCredentials {
  let parsed: unknown;
  try {
    parsed = JSON.parse(plaintext);
  } catch {
    throw new Error('Decrypted vault payload is not valid JSON');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Decrypted vault payload must be a credentials object');
  }

  const obj = parsed as Record<string, unknown>;
  const result: ProviderCredentials = {
    deepseekApiKey: typeof obj.deepseekApiKey === 'string' ? obj.deepseekApiKey : '',
    geminiApiKey: typeof obj.geminiApiKey === 'string' ? obj.geminiApiKey : '',
    openaiApiKey: typeof obj.openaiApiKey === 'string' ? obj.openaiApiKey : '',
  };

  if (typeof obj.deepseekBaseUrl === 'string') {
    result.deepseekBaseUrl = obj.deepseekBaseUrl;
  }
  if (typeof obj.openaiBaseUrl === 'string') {
    result.openaiBaseUrl = obj.openaiBaseUrl;
  }

  return result;
}

/**
 * Encrypts `ProviderCredentials` using PBKDF2-SHA256 (`210,000` iterations) + AES-256-GCM.
 * Delegates to Rust Tauri command `encrypt_vault` when running inside Tauri, with
 * automatic byte-compatible WebCrypto fallback.
 */
export async function encryptVault(
  credentials: ProviderCredentials,
  passphrase: string,
): Promise<EncryptedVaultPayload> {
  if (!passphrase) {
    throw new Error('Sync passphrase must not be empty');
  }

  const plaintext = JSON.stringify(credentials);

  if (isTauriRuntime()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      return await invoke<EncryptedVaultPayload>('encrypt_vault', {
        plaintext,
        passphrase,
      });
    } catch {
      // Gracefully fall back to wire-compatible WebCrypto below.
    }
  }

  const cryptoApi = getWebCrypto();
  const salt = new Uint8Array(SALT_LEN);
  const iv = new Uint8Array(IV_LEN);
  cryptoApi.getRandomValues(salt);
  cryptoApi.getRandomValues(iv);

  return encryptVaultTextWithParams(
    plaintext,
    passphrase,
    salt,
    iv,
    DEFAULT_E2EE_ITERATIONS,
    Date.now(),
  );
}

/**
 * Decrypts an `EncryptedVaultPayload` back into `ProviderCredentials`.
 * Rejects wrong passphrases, tampered ciphertext/IV/salt, and malformed metadata.
 */
export async function decryptVault(
  payload: EncryptedVaultPayload,
  passphrase: string,
): Promise<ProviderCredentials> {
  if (!passphrase) {
    throw new Error('Sync passphrase must not be empty');
  }

  if (isTauriRuntime()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const plaintext = await invoke<string>('decrypt_vault', {
        payload,
        passphrase,
      });
      return parseCredentialsJson(plaintext);
    } catch {
      // Fall back to wire-compatible WebCrypto (which will equally reject bad passphrases/tampering).
    }
  }

  const plaintext = await decryptVaultText(payload, passphrase);
  return parseCredentialsJson(plaintext);
}
