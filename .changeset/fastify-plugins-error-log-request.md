---
"@package/fastify-plugins": patch
---

The error handler logs an unhandled error with the request id, method, URL and route only. It logged the whole request before, so the raw headers and the cookies, with bearer tokens and session cookies, reached the logs.
