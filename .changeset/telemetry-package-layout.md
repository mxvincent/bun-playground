---
"@package/telemetry": patch
---

Move the resource detection and the register entrypoint into the `sdk/` concern, so that `src/` holds only `index.ts` at its root. The exported symbols do not change. The register entrypoint, which a process preloads to start the OpenTelemetry SDK from the environment configuration, moves from `src/register.ts` to `src/sdk/register.ts`.
