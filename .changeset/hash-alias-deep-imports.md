---
"@package/kubernetes": patch
"@application/account": patch
---

Replace the relative imports that climbed two levels or more with the `#` alias. `@package/kubernetes` declares `#*` in the `imports` field of its `package.json`, so a consumer resolves the alias without its own `paths`. Behavior does not change.
