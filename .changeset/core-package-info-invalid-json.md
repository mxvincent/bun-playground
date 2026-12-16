---
"@package/core": patch
---

`getPackageInfo` falls back to `defaultValues` only when the `package.json` does not exist or is not readable. It now throws when the file holds invalid JSON, and no longer prints errors to the console.
