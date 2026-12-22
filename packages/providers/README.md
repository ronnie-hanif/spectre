# @spectre-agent/providers

Model provider access for [Spectre](https://github.com/ronnie-hanif/spectre):
one client for Anthropic, OpenAI, and any OpenAI-compatible endpoint
(Vercel AI Gateway, Ollama, LiteLLM and other proxies).

- **Auth store** — credentials are kept encrypted at
  `~/.config/spectre/auth.json`; helpers include `listAuth()`, `authPath()`,
  and `firstConnectedProvider()`.
- **Catalog** — known models with context windows and capability metadata,
  used by the CLI's `/models` picker.
- **Client** — streaming completions with tool calls across providers, so the
  agent harness doesn't care which model is behind the endpoint.

Most users configure providers through `spectre` → `/connect`; this package
is the library underneath. MIT.
