---
title: Providers and models
audience: operator
order: 2
---

## Provider records

A provider record is one model service configuration: `providerType` (`openai-compatible`, `anthropic` or `gemini`), a display name, an optional base URL and an API key. Providers can be created in the settings interface or with `POST /api/v1/providers`. The API key is write-only — responses carry a `hasApiKey` flag instead, and the key never appears in logs.

- **Test connection** performs one probe against the service and reports ok/failure with a latency. An unreachable upstream is not an error state, just a failed probe result.
- **Sync models** replaces the provider's model list with the upstream catalogue.

## Model catalogue and defaults

Each model entry carries a context window and an output limit; entries the provider does not publish get conservative defaults. One model — or none — is stored as `chat.defaultModelId`; sessions without an explicit model follow it. Requests fail early with a clear error when neither a session model nor a default model exists.

## First-boot seed

For unattended starts (containers, scripts) the server accepts a provider seed through environment variables: `INFINIA_PROVIDER_TYPE`, `INFINIA_API_KEY`, `INFINIA_MODEL` and optional `INFINIA_BASE_URL`. The seed only applies while the provider store is still empty; afterwards the store is the single source of truth. The full list is in [Environment variables](environment).

Provider records are independent of sessions: changing or deleting a provider never rewrites history, but sessions pinned to its models will fail to start a new turn until another model is chosen.
