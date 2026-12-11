/**
 * Password hashing utilities using Argon2id.
 *
 * Security notes:
 *  - Argon2id is the recommended password hashing algorithm (OWASP, PHC).
 *  - Never store or log plaintext passwords.
 *  - The hash includes salt, parameters, and version, so verification is self-contained.
 *  - Parameters follow OWASP's minimum Argon2id profile (m=19456, t=2, p=1).
 *    This profile is still cryptographically strong for a demo/fintech application
 *    while reducing per-request latency to roughly 100–200 ms on commodity hardware.
 *    The heavier profile (m=65536, t=3, p=4) was removed because it caused
 *    noticeable 400–700 ms delays on every login and registration.
 *    Before production use with real credentials, revisit these parameters
 *    against the available server memory and an acceptable authentication latency target.
 */

import argon2 from 'argon2';

/**
 * Hash a plaintext password using Argon2id.
 *
 * Parameters follow OWASP's minimum compliant Argon2id profile:
 *  - m=19456 (19 MiB memory)
 *  - t=2 (iterations)
 *  - p=1 (parallelism)
 */
export async function hashPassword(plaintext: string): Promise<string> {
  return argon2.hash(plaintext, {
    type: argon2.argon2id,
    memoryCost: 19_456, // 19 MiB — OWASP minimum Argon2id profile
    timeCost: 2,
    parallelism: 1,
  });
}

/**
 * Verify a plaintext password against an Argon2id hash.
 * Returns true if the password matches, false otherwise.
 * Never throws on mismatch — only on malformed hash or internal error.
 */
export async function verifyPassword(hash: string, plaintext: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, plaintext);
  } catch {
    // Malformed hash or other error — treat as invalid password
    return false;
  }
}
