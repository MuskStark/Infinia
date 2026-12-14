/**
 * The install ledger (specs/packages R13, card R10.2): one `StorePort` key
 * holding the installed-package records, sorted by packageId in both
 * directions. The ledger is only ever rewritten wholesale by the installer,
 * so an unreadable stored value reads as empty.
 */
import { InstalledRecordSchema, JsonValueSchema, type StorePort } from '@infinia/v2-protocol'
import { z } from 'zod'

/** The single `StorePort` key holding the ledger (R13). */
export const LEDGER_KEY = 'store/ledger'

const LedgerSchema = z.object({ version: z.literal(1), packages: z.array(InstalledRecordSchema) })
export type InstallLedger = z.infer<typeof LedgerSchema>

function sorted(packages: InstallLedger['packages']): InstallLedger['packages'] {
  return [...packages].sort((a, b) => (a.packageId < b.packageId ? -1 : a.packageId > b.packageId ? 1 : 0))
}

/** Reads the ledger; a missing or unreadable value reads as empty (R13). */
export async function readLedger(store: StorePort): Promise<InstallLedger> {
  const raw = await store.get(LEDGER_KEY)
  if (raw === null) return { version: 1, packages: [] }
  const parsed = LedgerSchema.safeParse(raw)
  return parsed.success ? { version: 1, packages: sorted(parsed.data.packages) } : { version: 1, packages: [] }
}

/** Writes the ledger wholesale, sorted by packageId (R13). */
export async function writeLedger(store: StorePort, ledger: InstallLedger): Promise<void> {
  await store.set(LEDGER_KEY, JsonValueSchema.parse({ version: 1, packages: sorted(ledger.packages) }))
}
