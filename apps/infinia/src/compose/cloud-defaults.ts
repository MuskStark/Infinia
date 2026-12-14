/**
 * Built-in official cloud defaults (card R10.19, specs/store S-12 R1).
 * The official cloud is `https://www.infinia.fyi` (a Cloudflare Tunnel in
 * front of the cloud service). The store trust table holds the public key of
 * the production store signing key (`infinia cloud keys show` on the cloud
 * host); its private half lives only on that host and in its backups.
 * Loopback and private origins stay refused unless explicitly enabled.
 */

/** The official cloud origin. */
export const OFFICIAL_CLOUD_URL = 'https://www.infinia.fyi'

/** The official store's trust table, `{"<keyId>":"<base64 public key>"}`. */
export const OFFICIAL_STORE_KEY = '{"k_856d1860":"yRtBDNdxh+CTBdBaXVfJWkHXmgd7qb7+Y6hOckqaNdQ="}'

/** Loopback and private addresses are refused unless explicitly enabled. */
export const OFFICIAL_ALLOW_PRIVATE = false
