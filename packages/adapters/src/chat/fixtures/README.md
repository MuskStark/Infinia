# Chat wire fixtures

Captured from real upstreams (2026-12-03), never edited by hand.

- `deepseek-dsml-calls.txt` — the complete `content` text of one assistant
  message from a DeepSeek endpoint (`deepseek-flash`, OpenAI-compatible
  chat-completions API) that answered a native `tools` request with the tool
  call written as DSML markup instead of `tool_calls` deltas. Captured from
  the event log of the running application, so it is exactly what the adapter
  received after SSE framing.
- `deepseek-dsml-calls.reasoning.txt` — the reasoning text of the same message.
- `tool-call-json.txt` — a second form seen once from the same endpoint: the
  call as a JSON object inside a `<tool-call>` element (recovered from the
  session export; whitespace as exported).

New fixtures go here with the vendor, model id, API type and date above.
