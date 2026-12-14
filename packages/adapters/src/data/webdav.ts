/// <reference types="node" />

import type { BackupTransportConfig, BackupTransportPort } from '@infinia/v2-agent'

/**
 * WebDAV backup transport (specs/settings R41, specs/web R92 修订): the
 * `BackupTransportPort` implementation for WebDAV collections — which covers
 * 坚果云 as well, since its service address is an ordinary WebDAV endpoint.
 * Basic auth over the user's address + the write-only stored password; the
 * HTTP client arrives injected so tests run without any network.
 */

export interface WebDavTransportOptions {
  /** Injectable fetch — the adapter never touches a global. */
  fetchImpl: typeof fetch
}

/** Joins the config into the object URL of one target file. */
function fileUrl(config: BackupTransportConfig, fileName: string): string {
  const base = config.base.replace(/\/+$/, '')
  const dir = config.directory.replace(/^\/+|\/+$/g, '')
  return `${base}/${dir}/${fileName}`
}

/** The collection URL (without the file name). */
function collectionUrl(config: BackupTransportConfig): string {
  const base = config.base.replace(/\/+$/, '')
  const dir = config.directory.replace(/^\/+|\/+$/g, '')
  return `${base}/${dir}`
}

function authHeader(username: string, secret: string): string {
  return `Basic ${btoa(`${username}:${secret}`)}`
}

/** The message of a failed request: status + the status text for the toast. */
function statusError(status: number, statusText: string, what: string): Error {
  return new Error(`${what} failed with HTTP ${status} ${statusText}`.trimEnd())
}

export function createWebDavTransport(options: WebDavTransportOptions): BackupTransportPort {
  const fetchImpl = options.fetchImpl
  const probeOnce = async (config: BackupTransportConfig, secret: string, what: string): Promise<void> => {
    const response = await fetchImpl(collectionUrl(config), {
      method: 'PROPFIND',
      headers: {
        Authorization: authHeader(config.username, secret),
        Depth: '0',
      },
    })
    // 207 Multi-Status is the WebDAV success; 200 happens on lenient servers.
    if (response.status === 207 || response.status === 200) return
    throw statusError(response.status, response.statusText, what)
  }

  return {
    async probe(config, secret): Promise<void> {
      try {
        await probeOnce(config, secret, 'probe')
      } catch (error) {
        // A missing collection is not fatal: create it once and re-probe.
        const created = await fetchImpl(collectionUrl(config), {
          method: 'MKCOL',
          headers: { Authorization: authHeader(config.username, secret) },
        })
        if (created.status === 201 || created.status === 405) {
          await probeOnce(config, secret, 'probe')
          return
        }
        throw error
      }
    },

    async putFile(config, secret, fileName, bytes): Promise<void> {
      const requestInit: Parameters<typeof fetchImpl>[1] = {
        method: 'PUT',
        headers: {
          Authorization: authHeader(config.username, secret),
          'Content-Type': 'application/octet-stream',
        },
        body: bytes,
      }
      const response = await fetchImpl(fileUrl(config, fileName), requestInit)
      if (response.status !== 200 && response.status !== 201 && response.status !== 204) {
        throw statusError(response.status, response.statusText, 'upload')
      }
    },

    async getFile(config, secret, fileName): Promise<Uint8Array> {
      const response = await fetchImpl(fileUrl(config, fileName), {
        method: 'GET',
        headers: { Authorization: authHeader(config.username, secret) },
      })
      if (response.status !== 200) throw statusError(response.status, response.statusText, 'download')
      return new Uint8Array(await response.arrayBuffer())
    },
  }
}
