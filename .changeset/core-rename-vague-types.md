---
"@package/core": minor
---

Rename two exported types whose suffix described nothing: `PackageInfo` is now `PackageMetadata`, and `AsyncStoreManager` is now `AsyncStoreScope`. Behavior does not change. Update the imports of these names: the old names are removed.
