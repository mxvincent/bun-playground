---
"@package/fastify-plugins": patch
---

Move `src/helpers/endpoint.ts` to the `endpoint/` concern, so `src/` follows the package layout. The barrel exports the same symbols: behavior does not change.
