// File-picker payload helpers (spec S-20 E8): translate the Platform
// `accept` entries (MIME types or extensions) into Electron file filters and
// derive a `mediaType` for each picked file from its name.

import { readFile as readFileAsync, stat as statAsync } from 'node:fs/promises'
import { basename } from 'node:path'

import { IpcError } from '../ipc-contracts.js'

const MIME_EXTENSIONS: Readonly<Record<string, readonly string[]>> = {
  'image/png': ['png'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/gif': ['gif'],
  'image/webp': ['webp'],
  'image/svg+xml': ['svg'],
  'application/pdf': ['pdf'],
  'application/json': ['json'],
  'text/plain': ['txt'],
  'text/markdown': ['md', 'markdown'],
  'text/csv': ['csv'],
  'text/html': ['html', 'htm'],
}

const EXTENSION_MEDIA_TYPES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  json: 'application/json',
  txt: 'text/plain',
  md: 'text/markdown',
  markdown: 'text/markdown',
  csv: 'text/csv',
  html: 'text/html',
  htm: 'text/html',
}

/**
 * `accept` → Electron filters. `.ext` and `ext` entries pass through as
 * extensions; unknown MIME types are skipped (the dialog then shows all
 * files) rather than guessing a filter that could hide valid choices.
 */
export function acceptToFilters(accept: readonly string[] | undefined): Electron.FileFilter[] {
  if (accept === undefined || accept.length === 0) return []
  const extensions = new Set<string>()
  for (const entry of accept) {
    if (entry.startsWith('.')) {
      extensions.add(entry.slice(1).toLowerCase())
      continue
    }
    const mapped = MIME_EXTENSIONS[entry]
    if (mapped !== undefined) {
      for (const extension of mapped) extensions.add(extension)
      continue
    }
    if (/^[a-zA-Z0-9]+$/.test(entry)) extensions.add(entry.toLowerCase())
  }
  if (extensions.size === 0) return []
  return [{ name: 'Allowed files', extensions: [...extensions] }]
}

/** Best-effort media type from the file name; unknown → application/octet-stream. */
export function mediaTypeOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.')
  if (dot <= 0) return 'application/octet-stream'
  const extension = fileName.slice(dot + 1).toLowerCase()
  return EXTENSION_MEDIA_TYPES[extension] ?? 'application/octet-stream'
}

/**
 * Per-file cap of `platform:pickFiles` (〔2026-12-13 补 · 代码审查〕): a
 * chosen file is read whole into memory and base64-encoded for the renderer,
 * so it carries the same 20 MiB cap as an upload (specs/http R28). Checked
 * through `stat` before a single byte is read.
 */
export const MAX_PICKED_FILE_BYTES = 20 * 1024 * 1024

/** One picked file as `platform:pickFiles` returns it (S-20 R28). */
export interface PickedFile {
  name: string
  mediaType: string
  sizeBytes: number
  contentBase64: string
}

/**
 * Reads every chosen file. All sizes are checked first, so an oversized file
 * fails the whole selection with `FILE_TOO_LARGE` before anything is read.
 */
export async function readPickedFiles(
  filePaths: readonly string[],
  io: { readFile?: (path: string) => Promise<Buffer> } = {},
): Promise<PickedFile[]> {
  const readFile = io.readFile ?? ((path: string) => readFileAsync(path))
  for (const filePath of filePaths) {
    const sizeBytes = (await statAsync(filePath)).size
    if (sizeBytes > MAX_PICKED_FILE_BYTES) {
      throw new IpcError(
        'FILE_TOO_LARGE',
        `${JSON.stringify(basename(filePath))} is ${sizeBytes} bytes; platform:pickFiles reads at most ${MAX_PICKED_FILE_BYTES} bytes per file`,
      )
    }
  }
  const files: PickedFile[] = []
  for (const filePath of filePaths) {
    const content = await readFile(filePath)
    files.push({
      name: basename(filePath),
      mediaType: mediaTypeOf(filePath),
      sizeBytes: content.byteLength,
      contentBase64: content.toString('base64'),
    })
  }
  return files
}
