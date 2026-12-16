---
"@package/core": patch
---

`getPackageInfo` falls back to `defaultValues` only when the `package.json` does not exist, is not readable or is a directory. It now throws an `InvalidJsonFileError`, with the path of the file, when the file holds invalid JSON, and no longer prints errors to the console. `readJsonFileSync` throws the same `InvalidJsonFileError` for invalid JSON, and a `FileNotReadableError` for a directory. `FileNotReadableError` keeps the error of the failed read as its `cause`, so its system error code (`ENOENT`, `EISDIR`, `EMFILE`, …) stays visible.
