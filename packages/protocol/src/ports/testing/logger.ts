import type { LogFieldValue, LogRecord, Logger } from '../misc.js'

/**
 * Recording `Logger`: every record is appended to a shared sink, with the
 * logger's own fields merged over its parents'. `child()` shares the sink so
 * assertions can filter by fields (e.g. `sessionId`).
 */
export class FakeLogger implements Logger {
  private readonly sink: LogRecord[]
  private readonly inherited: Record<string, LogFieldValue>

  constructor(sink?: LogRecord[], inherited?: Record<string, LogFieldValue>) {
    this.sink = sink ?? []
    this.inherited = inherited ?? {}
  }

  /** Every record written by this logger and its children, oldest first. */
  get entries(): readonly LogRecord[] {
    return this.sink
  }

  debug(message: string, fields?: Record<string, LogFieldValue>): void {
    this.write('debug', message, fields)
  }

  info(message: string, fields?: Record<string, LogFieldValue>): void {
    this.write('info', message, fields)
  }

  warn(message: string, fields?: Record<string, LogFieldValue>): void {
    this.write('warn', message, fields)
  }

  error(message: string, fields?: Record<string, LogFieldValue>): void {
    this.write('error', message, fields)
  }

  child(fields: Record<string, LogFieldValue>): Logger {
    return new FakeLogger(this.sink, { ...this.inherited, ...fields })
  }

  private write(
    level: LogRecord['level'],
    message: string,
    fields?: Record<string, LogFieldValue>,
  ): void {
    this.sink.push({ level, message, fields: { ...this.inherited, ...fields } })
  }
}
