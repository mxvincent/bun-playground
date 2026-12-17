# @package/rabbitmq

## 0.3.1

### Patch Changes

- [#487](https://github.com/mxvincent/bun-playground/pull/487) [`486895f`](https://github.com/mxvincent/bun-playground/commit/486895f08509c9b5f859dce6b601f14630796755) Thanks [@mxvincent](https://github.com/mxvincent)! - Organize the source files by concern (`amqp`, `config`, `errors`, `management`, `topology`). The exported symbols do not change.
- Updated dependencies [[`e09a958`](https://github.com/mxvincent/bun-playground/commit/e09a9588d69815772baa9809dd49ce27ecf51542), [`f14f448`](https://github.com/mxvincent/bun-playground/commit/f14f448749c451bdc05a4efb550ac8a1abaaa9e4), [`2112769`](https://github.com/mxvincent/bun-playground/commit/21127691d68c52b7a1b6a301826c67b3ee8afd13), [`e60127f`](https://github.com/mxvincent/bun-playground/commit/e60127ff080b140bb8b2e5879ade5e7393fa2734), [`f14f448`](https://github.com/mxvincent/bun-playground/commit/f14f448749c451bdc05a4efb550ac8a1abaaa9e4), [`85d13cb`](https://github.com/mxvincent/bun-playground/commit/85d13cb04cad8f3d61c53920f71f2b3efbe13bff)]:
  - @package/core@0.4.0
  - @package/telemetry@0.2.2
  - @package/json-schema@0.2.2

## 0.3.0

### Minor Changes

- [#391](https://github.com/mxvincent/bun-playground/pull/391) [`2d8dfde`](https://github.com/mxvincent/bun-playground/commit/2d8dfde2e25f84a463aa821a1af23386151c9b3e) Thanks [@mxvincent](https://github.com/mxvincent)! - `RabbitMQManagementAPIError` extends `AmqpBaseError` (and so `BaseError`) with the code `RABBITMQ_MANAGEMENT_API_ERROR`. Breaking: the HTTP status of the RabbitMQ management API response moves from `statusCode` to `responseStatus`, and `statusText` becomes `responseStatusText`; the error also carries the `requestUrl`, and `toJSON()` returns all three. `statusCode` is now the status a service returns to its own client and stays 500. `error.name` becomes `'RabbitMQManagementAPIError'` instead of `'Error'`, and `toString()` returns `'[RABBITMQ_MANAGEMENT_API_ERROR] <message>'` instead of `'Error: <message>'`. A Fastify service that lets the error reach `fastifyErrorHandler` now answers with a 500 whose body is the error's `toJSON()` instead of the generic `InternalServerError`; #400 changes that handler so the body of a 5xx error hides its context, `requestUrl` included. Consumers read `error.responseStatus` and `error.responseStatusText` instead of `error.statusCode` and `error.statusText`, pass `{ requestUrl, responseStatus, responseStatusText }` to the constructor instead of `{ statusCode, statusText }`, and update any check on `error.name` or `error.toString()`.

- [#360](https://github.com/mxvincent/bun-playground/pull/360) [`6af3748`](https://github.com/mxvincent/bun-playground/commit/6af3748e2666d503d6d7f24464d895142b78f492) Thanks [@mxvincent](https://github.com/mxvincent)! - Throw the existing typed errors instead of a plain `Error`: `AmqpClientError` when `getDefaultChannel()` or `getConnectionManager()` is called before the client is initialized, `AmqpConfigError` when `AmqpQueue.argumentEquals()` compares queues with different names, and `RabbitMQManagementAPIError` (with the response status) when `getQueue()` receives a status other than 200 or 404. Messages do not change.

### Patch Changes

- [#345](https://github.com/mxvincent/bun-playground/pull/345) [`689346a`](https://github.com/mxvincent/bun-playground/commit/689346a75743a2e3a52fad974bec57f5d254d7e8) Thanks [@mxvincent](https://github.com/mxvincent)! - Align the code with the code-style rules that Biome now enforces: exported functions are arrow functions assigned to a `const`, non-null assertions are replaced by narrowing, and Node.js builtins are imported with the `node:` prefix. No export is renamed or removed, and behavior does not change.

- [#459](https://github.com/mxvincent/bun-playground/pull/459) [`2ee1042`](https://github.com/mxvincent/bun-playground/commit/2ee1042117a536175912060f2cc289b94b9d1aac) Thanks [@mxvincent](https://github.com/mxvincent)! - A consumer with `logMessageContent: false` no longer logs the content of a failed message. The content was logged for every message that failed in the handler or could not be parsed.

- [#458](https://github.com/mxvincent/bun-playground/pull/458) [`32ae423`](https://github.com/mxvincent/bun-playground/commit/32ae423a27aa041d04bad9ab5f0425c73c4c2194) Thanks [@mxvincent](https://github.com/mxvincent)! - A message sent to a retry queue keeps the properties and headers of the failed message (trace context, `contentType`, `messageId`, `correlationId`, `timestamp`, `deliveryMode` and the others). Only the retry attempt header changes. `userId` is left out, because RabbitMQ rejects a message whose `userId` is not the user of the publishing connection. `expiration` is left out, because it would shorten the TTL of the retry queues. The `CC` and `BCC` headers are left out, because RabbitMQ would route a copy of the retried message to the queues they name.

- Updated dependencies [[`689346a`](https://github.com/mxvincent/bun-playground/commit/689346a75743a2e3a52fad974bec57f5d254d7e8), [`90fde15`](https://github.com/mxvincent/bun-playground/commit/90fde158079cdee868fb41ef915912a9d43a1454), [`607bb09`](https://github.com/mxvincent/bun-playground/commit/607bb09cbff3f25d557b839f08050ba716c958e9)]:
  - @package/core@0.3.0
  - @package/json-schema@0.2.1
  - @package/telemetry@0.2.1

## 0.2.0

### Minor Changes

- [#29](https://github.com/mxvincent/bun-playground/pull/29) [`0f630df`](https://github.com/mxvincent/bun-playground/commit/0f630df00eaabc08ed39512b90de77e29153dccc) Thanks [@mxvincent](https://github.com/mxvincent)! - `RabbitMQManagementClient.listQueues()` lists the queues of the configured vhost.

### Patch Changes

- [#162](https://github.com/mxvincent/bun-playground/pull/162) [`f6c3286`](https://github.com/mxvincent/bun-playground/commit/f6c32868aef0e2d50856720998b8d457c6ce8d73) Thanks [@mxvincent](https://github.com/mxvincent)! - `AmqpQueue.retryFailureQueueFrom` and `unprocessableQueueFrom` name the queue they create in their error. Both said "retry attempt queue".

- [#159](https://github.com/mxvincent/bun-playground/pull/159) [`7a29333`](https://github.com/mxvincent/bun-playground/commit/7a29333a35d7fbc26379cbc97533ba016a7ddfbe) Thanks [@mxvincent](https://github.com/mxvincent)! - `getAmqpConnectionUrl` percent-encodes the username, the password and the vhost (`/` becomes `%2F`). A password holding `@`, `:` or `/` produced an invalid URL.

- [#157](https://github.com/mxvincent/bun-playground/pull/157) [`c329f86`](https://github.com/mxvincent/bun-playground/commit/c329f86126dae375b17c9b8ceffe404a518aaf22) Thanks [@mxvincent](https://github.com/mxvincent)! - The consumer retries a message whose handler fails when `retryAttempts` is set: it sends it to the next retry attempt queue, then to the retry failure queue. The condition was inverted: with retries enabled, the message was acked and lost; without, it was sent to the retry failure queue. Without retries, the failed message is now nacked instead of acked, so the queue settings of RabbitMQ decide what happens to it.

- [#161](https://github.com/mxvincent/bun-playground/pull/161) [`6b3f2e0`](https://github.com/mxvincent/bun-playground/commit/6b3f2e0a00baa7b250968c14d70f380c9c9e177f) Thanks [@mxvincent](https://github.com/mxvincent)! - `RabbitMQManagementClient.configureQueue()` and `diffQueueBindings()` now read the right queue when its name holds `/`, `#`, `?` or `%`. The name was put in the management API URL as is, so these methods read the arguments and bindings of another resource, or failed, and `configureQueue()` could reconfigure the queue from wrong data.

- [#160](https://github.com/mxvincent/bun-playground/pull/160) [`3c7d7cc`](https://github.com/mxvincent/bun-playground/commit/3c7d7cc953dbdc605788c2cb721c36a65e88fa4c) Thanks [@mxvincent](https://github.com/mxvincent)! - `RabbitMQManagementClient.configureQueue()` rejects with a `RabbitMQManagementAPIError` when it reconfigures a queue whose arguments changed and the management API refuses to create the shovel that moves its messages (shovel plugin disabled, missing permissions). It used to wait forever for the source queue to drain. Callers of `configureQueue()` should handle this error.

- [#158](https://github.com/mxvincent/bun-playground/pull/158) [`1eb15a3`](https://github.com/mxvincent/bun-playground/commit/1eb15a3b6ab78dd07da1732fbcfdbe1872e0110a) Thanks [@mxvincent](https://github.com/mxvincent)! - With `keepUnprocessableMessages`, the consumer sends an invalid message to the unprocessable queue of the consumed queue (`<queue>.unprocessable`, exported as `getUnprocessableQueueName`). It sent it to `<queue>.retry-undefined`.

- Updated dependencies [[`5b364a5`](https://github.com/mxvincent/bun-playground/commit/5b364a5ffe8e118ec28f54011b13fd170b898f8c), [`b8d8304`](https://github.com/mxvincent/bun-playground/commit/b8d83041f296ee7cfd3f672502478017c8f1bb22), [`e54b6e7`](https://github.com/mxvincent/bun-playground/commit/e54b6e730e9cdd3231492a67eeb781cf03da7ebd), [`5f49412`](https://github.com/mxvincent/bun-playground/commit/5f494125741d52c374841be34b2566a673041c87), [`23af85d`](https://github.com/mxvincent/bun-playground/commit/23af85dfca984aa4832011a95f9bacfacfdee00d), [`f811014`](https://github.com/mxvincent/bun-playground/commit/f811014b8d8d5ba9e7668f477ec17b136e9c088a), [`e94fb89`](https://github.com/mxvincent/bun-playground/commit/e94fb89a58b4c022177b528e6a25a48abee75f6f), [`8b57bd3`](https://github.com/mxvincent/bun-playground/commit/8b57bd35f20eb3ca8a60f1e5b5072bae9e439df5), [`060805c`](https://github.com/mxvincent/bun-playground/commit/060805cbbaf76ee75508055b22108a11cb706dee), [`6377fc7`](https://github.com/mxvincent/bun-playground/commit/6377fc70d6b3657ac2d65d7846362b2d2be16c19), [`18f53aa`](https://github.com/mxvincent/bun-playground/commit/18f53aa2878de50d0f76fb253cd7975247b1720e), [`d7ffbcf`](https://github.com/mxvincent/bun-playground/commit/d7ffbcf354143823ef2f5ece6bc18dc373fcb8c8), [`72de898`](https://github.com/mxvincent/bun-playground/commit/72de898b9e9be2e158bf511666c5a6434f8b2431), [`b0203a8`](https://github.com/mxvincent/bun-playground/commit/b0203a8871ddee45cd406e1540e000b6db1b1f37), [`2736e1b`](https://github.com/mxvincent/bun-playground/commit/2736e1b9c24419f43c4a3e7e62a892eb1aca11c7), [`96d326a`](https://github.com/mxvincent/bun-playground/commit/96d326a3319c4db27f3dadfc02c388c9bbe2106d), [`1476111`](https://github.com/mxvincent/bun-playground/commit/14761117ec7a38a4d0c45fcae50218349fd6cb32), [`058dd92`](https://github.com/mxvincent/bun-playground/commit/058dd92925cd8cb2f69644c6a1db8506eb3da78f), [`d9631ae`](https://github.com/mxvincent/bun-playground/commit/d9631aee093dd1244617064d14e828cf721e6f53), [`71a878c`](https://github.com/mxvincent/bun-playground/commit/71a878c9cac3244e10b8ac9701555d620c3cde96)]:
  - @package/core@0.2.0
  - @package/errors@0.2.0
  - @package/json-schema@0.2.0
  - @package/telemetry@0.2.0

## 0.1.0

### Minor Changes

- [#1](https://github.com/mxvincent/bun-playground/pull/1) [`465b25c`](https://github.com/mxvincent/bun-playground/commit/465b25c8f83f53d73f67aef2b8293673c5ded297) Thanks [@mxvincent](https://github.com/mxvincent)! - Initial release

### Patch Changes

- Updated dependencies [[`465b25c`](https://github.com/mxvincent/bun-playground/commit/465b25c8f83f53d73f67aef2b8293673c5ded297)]:
  - @package/json-schema@0.1.0
  - @package/telemetry@0.1.0
  - @package/errors@0.1.0
  - @package/core@0.1.0
