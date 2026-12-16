---
"@package/rabbitmq": patch
---

A message sent to a retry queue keeps the properties and headers of the failed message (trace context, `contentType`, `messageId`, `correlationId`, `timestamp`, `deliveryMode` and the others). Only the retry attempt header changes. `userId` is left out, because RabbitMQ rejects a message whose `userId` is not the user of the publishing connection. `expiration` is left out, because it would shorten the TTL of the retry queues. The `CC` and `BCC` headers are left out, because RabbitMQ would route a copy of the retried message to the queues they name.
