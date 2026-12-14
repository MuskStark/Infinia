import type { ByteSource } from '@infinia/v2-protocol'

/** Lowercase hex of the bytes. */
export function hexOf(bytes: Uint8Array): string {
  let text = ''
  for (const byte of bytes) text += byte.toString(16).padStart(2, '0')
  return text
}

/** `acc_` + 12 lowercase hex digits (specs/account「资源形状」). */
export function newAccountId(bytes: ByteSource): string {
  return `acc_${hexOf(bytes.bytes(6))}`
}

/** `ses_` + 12 lowercase hex digits: a device session id. */
export function newDeviceId(bytes: ByteSource): string {
  return `ses_${hexOf(bytes.bytes(6))}`
}
