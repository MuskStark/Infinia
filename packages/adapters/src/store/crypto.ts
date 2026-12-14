/**
 * Re-exports of the two crypto primitives the store core needs (S-12, card
 * R10.9). The implementations live with the cloud adapters (card R10.8) so
 * both domains share one code path.
 */
export { sha256Of, verifyEd25519 } from '../cloud/crypto.js'
