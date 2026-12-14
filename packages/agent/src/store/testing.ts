import type { Ed25519Verifier, GuardedHttpInit, GuardedHttpResponse, GuardedHttpPort } from '@infinia/v2-protocol'

/**
 * Test doubles for the store domain. The signer uses real Ed25519 over
 * WebCrypto (the core imports no `node:crypto`, and the examples E1–E3 must
 * exercise actual signature verification); the HTTP port is a scripted
 * stand-in for the guarded adapter.
 */

/** A generated Ed25519 identity the trust table can list as `base64(publicKeyBytes)`. */
export interface TestStoreSigner {
  keyId: string
  /** Raw 32-byte public key; base64-encode it for the `storeKey` table. */
  publicKeyBytes: Uint8Array
  /** base64 Ed25519 signature over the UTF-8 bytes of `payload`. */
  sign(payload: string): Promise<string>
}

/** The WebCrypto key type of the global `crypto.subtle` API (kept import-free). */
type WebCryptoKey = Parameters<typeof crypto.subtle.sign>[1]

/** Real Ed25519 key pair from WebCrypto; the default keyId fits the R17 grammar. */
export async function makeTestSigner(keyId = 'k_00000000'): Promise<TestStoreSigner> {
  // Asymmetric generation always resolves to a pair; the stdlib types it as a union.
  const pair = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as unknown as {
    privateKey: WebCryptoKey
    publicKey: WebCryptoKey
  }
  const { privateKey, publicKey } = pair
  const publicKeyBytes = new Uint8Array(await crypto.subtle.exportKey('raw', publicKey))
  return {
    keyId,
    publicKeyBytes,
    async sign(payload: string) {
      const signature = await crypto.subtle.sign('Ed25519', privateKey, new TextEncoder().encode(payload))
      return Buffer.from(signature).toString('base64')
    },
  }
}

/** WebCrypto-backed {@link Ed25519Verifier} — the shape the adapter implements. */
export function webCryptoEd25519Verifier(): Ed25519Verifier {
  return async (payload, signature, publicKey) => {
    // Copies into buffer-backed views: WebCrypto does not take views that may
    // be backed by a `SharedArrayBuffer`.
    const key = await crypto.subtle.importKey('raw', new Uint8Array(publicKey), { name: 'Ed25519' }, false, ['verify'])
    return crypto.subtle.verify('Ed25519', key, new Uint8Array(signature), new Uint8Array(payload))
  }
}

/** A guarded-port rejection carrying a transport `code` (`ADDRESS_REFUSED`, …). */
export class FakeTransportError extends Error {
  readonly code: string

  constructor(code: string, message = `transport failed: ${code}`) {
    super(message)
    this.name = 'FakeTransportError'
    this.code = code
  }
}

export interface FakeHttpRoute {
  /** Matched by prefix against the request URL. */
  prefix: string
  /** Answers the request; throwing (e.g. a {@link FakeTransportError}) rejects the fetch. */
  handle(url: string, init: GuardedHttpInit): Promise<GuardedHttpResponse>
}

/** Scripted {@link GuardedHttpPort}: records every call, answers via the first matching route. */
export class FakeGuardedHttp implements GuardedHttpPort {
  readonly calls: Array<{ url: string; init: GuardedHttpInit }> = []
  private readonly routes: readonly FakeHttpRoute[]

  constructor(routes: readonly FakeHttpRoute[]) {
    this.routes = routes
  }

  // An arrow property: the module fence's textual pattern for global calls
  // would otherwise match this method declaration of the port's own name.
  readonly request = async (url: string, init: GuardedHttpInit): Promise<GuardedHttpResponse> => {
    this.calls.push({ url, init })
    const route = this.routes.find((candidate) => url.startsWith(candidate.prefix))
    if (route === undefined) throw new FakeTransportError('NETWORK_FAILED', `no scripted route for ${url}`)
    return route.handle(url, init)
  }
}
