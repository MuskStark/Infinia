import { createHmac } from 'node:crypto'

/**
 * Launch-proof derivation for the bearer-exempt health route (specs/http
 * RULES R54, 〔2026-12-30 补 · 安全审查〕): HMAC-SHA256 over the per-launch
 * nonce keyed by the launch token, lowercase hex. The desktop supervisor
 * (specs/desktop R2) recomputes the same value from the token and nonce it
 * generated, so a 200 health answer only counts as OUR child when this proof
 * matches — an impostor that grabbed the port in the probe window knows
 * neither input and cannot produce it. The response carries this one-way
 * derivation only; it never echoes the nonce or the token.
 */
export function launchHealthProof(launchToken: string, launchNonce: string): string {
  return createHmac('sha256', launchToken).update(launchNonce).digest('hex')
}
