/**
 * Ports of the data domain (specs/settings R41): the archive codec (zip
 * pack/unpack — pure computation, implemented by the adapters) and the cloud
 * backup transport (WebDAV/坚果云 — network I/O, implemented by the
 * adapters). The core services stay free of I/O.
 */

/** One flat file of a data-directory archive; `path` uses `/` separators. */
export interface ArchiveEntry {
  path: string
  bytes: Uint8Array
}

/** Pack/unpack the data-directory archives (store-method zip). */
export interface ArchiveCodec {
  /** Pack the entries into an archive; names must be UTF-8 safe. */
  pack(entries: readonly ArchiveEntry[]): Uint8Array
  /** Unpack an archive; a corrupt archive rejects (never returns garbage). */
  unpack(archive: Uint8Array): ArchiveEntry[]
}

/**
 * The non-secret part of a cloud target config, resolved from `ext.data`
 * (specs/settings R41). `base` is the WebDAV collection URL; 坚果云 resolves
 * to the fixed service address.
 */
export interface BackupTransportConfig {
  base: string
  username: string
  directory: string
}

/**
 * The cloud backup transport port (WebDAV/坚果云). Every method talks to the
 * target with basic auth over the injected fetch; network failures reject and
 * the caller maps them onto `UPSTREAM_TARGET_FAILED`.
 */
export interface BackupTransportPort {
  /** Probe connectivity (e.g. an OPTIONS/PROPFIND round trip). */
  probe(config: BackupTransportConfig, secret: string): Promise<void>
  /** Store `fileName` under the configured directory (overwrites). */
  putFile(config: BackupTransportConfig, secret: string, fileName: string, bytes: Uint8Array): Promise<void>
  /** Read `fileName` from the configured directory; missing → reject. */
  getFile(config: BackupTransportConfig, secret: string, fileName: string): Promise<Uint8Array>
}
