---
"@package/fastify-plugins": patch
---

The error handler logs an unhandled error with the request id, method, route (`path`, as in the request context) and URL without its query string only. It logged the whole request before, so the raw headers and the cookies, with bearer tokens and session cookies, reached the logs. The query string is left out because it can carry a token too.
