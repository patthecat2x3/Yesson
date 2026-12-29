import type { CryptoKeyring } from '../security/crypto-keyring.js';

export const RAG_PROVIDER_KEY_PURPOSE = 'rag-provider-key' as const;

export interface EncryptedRagSecretRecord {
  readonly encrypted: string;
  readonly kid: string;
  readonly prefix: string;
}

/**
 * Extracts a short, non-sensitive display prefix for a RAG provider API key
 * (never exposes more than 8 leading characters, or fewer for short keys).
 */
export function extractRagApiKeyPrefix(rawApiKey: string): string {
  const trimmed = rawApiKey.trim();
  if (trimmed.length === 0) {
    throw new Error('RAG provider API key must not be empty');
  }
  if (trimmed.length <= 8) {
    return `${trimmed.slice(0, Math.min(2, trimmed.length))}...`;
  }
  return `${trimmed.slice(0, 6)}...`;
}

/**
 * Encrypts a RAG provider API key (embedding, rerank, or external vector store)
 * using AES-256-GCM via the unified `CryptoKeyring` (`purpose: 'rag-provider-key'`).
 */
export function encryptRagProviderApiKey(
  keyring: CryptoKeyring,
  rawApiKey: string,
): EncryptedRagSecretRecord {
  const trimmed = rawApiKey.trim();
  if (trimmed.length === 0) {
    throw new Error('RAG provider API key must not be empty');
  }
  return {
    encrypted: keyring.encrypt(trimmed, RAG_PROVIDER_KEY_PURPOSE),
    kid: keyring.activeKid,
    prefix: extractRagApiKeyPrefix(trimmed),
  };
}

/**
 * Decrypts a stored `rag_provider_config.*_api_key_encrypted` ciphertext via
 * the unified `CryptoKeyring` (`purpose: 'rag-provider-key'`).
 */
export function decryptRagProviderApiKey(keyring: CryptoKeyring, ciphertext: string): string {
  return keyring.decrypt(ciphertext, RAG_PROVIDER_KEY_PURPOSE);
}

/**
 * Re-encrypts a stored RAG provider API key under `keyring.activeKid` when needed.
 */
export function rotateRagProviderApiKey(
  keyring: CryptoKeyring,
  ciphertext: string,
): { encrypted: string; kid: string; rotated: boolean } {
  const { ciphertext: nextCiphertext, rotated } = keyring.rotateCiphertext(
    ciphertext,
    RAG_PROVIDER_KEY_PURPOSE,
  );
  return {
    encrypted: nextCiphertext,
    kid: keyring.activeKid,
    rotated,
  };
}
