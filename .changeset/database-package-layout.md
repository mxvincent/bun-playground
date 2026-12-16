---
'@package/database': patch
---

Organise the source by concern. The pagination fixtures (`slice()`, `createAuthors()`, `createDateContainers()`, `Author`, `DateContainer`) and `InvalidSliceOptionError` move to `test-helpers/` and are no longer exported: no other workspace imports them.
