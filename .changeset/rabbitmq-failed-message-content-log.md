---
"@package/rabbitmq": patch
---

A consumer with `logMessageContent: false` no longer logs the content of a failed message. The content was logged for every message that failed in the handler or could not be parsed.
