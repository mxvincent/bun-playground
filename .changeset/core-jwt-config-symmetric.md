---
"@package/core": patch
---

`JWTConfigSchema` accepts a symmetric configuration (`secret`) when it is validated by ajv with `removeAdditional`, as `@package/json-schema` does. Before, ajv removed `secret` while it tried the asymmetric branch, and every symmetric configuration was rejected. A configuration with both `secret` and `jwksUri` is rejected. `AsymmetricJWTConfig` gains `secret?: never` and `SymmetricJWTConfig` gains `jwksUri?: never`.
