---
title: First-time setup
audience: end-user
order: 3
---

The first launch shows a three-step setup wizard. It is complete when the app stops showing it — the status is derived from the two probes below, nothing else is stored.

## 1. Add a provider

A provider is one model service configuration: a type (`openai-compatible`, `anthropic` or `gemini`), a name, an interface address and an API key. Paste a key, press **Test connection**, then **Sync models** to pull the model list. The key is write-only: it is stored, never returned by the API, and never printed to logs. Details in [Providers and models](../configuration/providers-and-models).

## 2. Pick the default model

Choose which model new sessions use. The default model is what makes the setup wizard disappear — a provider without a key does not count as configured. You can override the model per session at any time.

## 3. Confirm the sandbox level

The sandbox decides what tools may do to your machine. The default is **workspace-write**: tools may modify files inside the bound workspace and ask before anything riskier. Read what each level means in [Sandbox levels](../permissions/sandbox-levels) before raising it — full access skips most confirmation prompts and needs an explicit confirmation each time you grant it.

That is all. After the wizard, sending a message to a real model is the quickest end-to-end check; if anything fails, [troubleshooting](troubleshooting) shows where to look first.
