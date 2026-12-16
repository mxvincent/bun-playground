---
"@package/fastify-plugins": patch
---

The error handler answers an error of the request payload stream, such as an upload aborted by the client or a failed decompression in a `preParsing` hook, with the 400 status code that Fastify gives it, and no longer logs it as `Unhandled error`. It answered 500 before. The handler records these errors with a `preParsing` hook that it appends to every route registered after it.
