/// <reference types="node" />

import type { HttpInit, HttpPort, HttpResponse } from '../http.js'
import { PortError } from './port-error.js'

/** Recorded `fetch` invocation; `init`/`signal` stored as given. */
export interface HttpCall {
  url: string
  init?: HttpInit
  signal?: AbortSignal
}

/**
 * Programmable `HttpPort`: responses are queued per call (default `200` with
 * an empty body), injected failures reject in order before responses, and
 * every invocation is recorded. An already-aborted `signal` rejects with an
 * `'ABORTED'` error, matching the port contract.
 */
export class FakeHttpPort implements HttpPort {
  readonly calls: HttpCall[] = []

  private readonly responses: HttpResponse[] = []
  private readonly failures: Error[] = []

  /** Queue the response returned by the next `fetch`. */
  enqueue(response: HttpResponse): void {
    this.responses.push(response)
  }

  /** Make the next `fetch` reject, e.g. DNS failure or deadline timeout. */
  enqueueFailure(error: Error): void {
    this.failures.push(error)
  }

  async fetch(url: string, init?: HttpInit, signal?: AbortSignal): Promise<HttpResponse> {
    const call: HttpCall = { url }
    if (init !== undefined) call.init = init
    if (signal !== undefined) call.signal = signal
    this.calls.push(call)
    if (signal?.aborted) throw new PortError('ABORTED', `request to '${url}' was aborted`)
    const failure = this.failures.shift()
    if (failure !== undefined) throw failure
    return this.responses.shift() ?? { status: 200, headers: {}, body: '' }
  }
}
