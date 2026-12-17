---
"@package/fastify-plugins": patch
---

The error handler answers an error of the request payload stream, such as an upload aborted by the client or a failed decompression in a `preParsing` hook, with the 400 status code that Fastify gives it, and no longer logs it as `Unhandled error`. It answered 500 before. The response body holds a generic message and the `INVALID_REQUEST_PAYLOAD` code, not the message of the error: a stream of a `preParsing` hook can fail for a server-side reason, and its message can describe internal hosts. The handler records these errors with a `preParsing` hook that it appends to every route registered after it.
