import { jsonToBuffer, type Optional } from '@package/core'
import {
	createValidationFunction,
	JsonSchemaValidationError,
	type Static,
	type TObject,
	type TSchema
} from '@package/json-schema'
import { logger } from '@package/telemetry'

import type { ChannelWrapper } from 'amqp-connection-manager'
import type { ConsumeMessage, Options } from 'amqplib'

import { AmqpParseMessageError } from '../errors/amqp-parse-message-error'
import type { AmqpQueue } from '../topology/queue'
import type { AmqpClient } from './client'
import {
	getRetryAttemptQueueName,
	getRetryFailureQueueName,
	getUnprocessableQueueName,
	RETRY_ATTEMPTS_HEADER
} from './retry'

function getMessageRetryAttempt(message: ConsumeMessage) {
	const headers = message.properties?.headers ?? {}
	return headers[RETRY_ATTEMPTS_HEADER] ?? 0
}

/**
 * Returns the publish options of a retried message: the properties and headers of the original
 * message, with the retry attempt header set.
 * `userId` is left out, because RabbitMQ rejects a message whose `userId` is not the user of the
 * connection that publishes it, and `clusterId` cannot be published.
 * `expiration` is left out, because RabbitMQ applies the lower of the message TTL and the queue
 * TTL: it would shorten the backoff of a retry queue and drop the message from the retry failure
 * queue.
 * The `CC` and `BCC` headers are left out, because RabbitMQ reads them as extra routing keys on
 * every publish and would route a copy of the retried message to the queues they name.
 */
function getRetryPublishOptions(message: ConsumeMessage, attempt: number): Options.Publish {
	const {
		userId: _userId,
		clusterId: _clusterId,
		expiration: _expiration,
		headers = {},
		...properties
	} = message.properties
	const { CC: _cc, BCC: _bcc, ...retriedHeaders } = headers
	return {
		...properties,
		headers: { ...retriedHeaders, [RETRY_ATTEMPTS_HEADER]: attempt }
	}
}

export interface ConsumerOptions<Schema extends TSchema> {
	/**
	 * Queue from which messages will be pulled
	 */
	queue: string | AmqpQueue

	/**
	 * Schema used to validate message content
	 */
	schema: Schema

	/**
	 * Function that handles message processing
	 * @param event
	 */
	handler: (event: Static<Schema>) => Promise<void>

	/**
	 * Limit message processing concurrency
	 */
	concurrency: number

	/**
	 * Configure the number of retry attempts for message processing.
	 */
	retryAttempts: number

	/**
	 * Keep unprocessable messages in a dedicated queue.
	 */
	keepUnprocessableMessages: boolean

	/**
	 * Embed message content in logs.
	 */
	logMessageContent: boolean

	/**
	 * Channel used to configure subscription
	 */
	channel?: ChannelWrapper
}

export class Consumer<Schema extends TObject> {
	readonly queue: string
	readonly queueConfig?: AmqpQueue
	readonly options: Pick<
		ConsumerOptions<Schema>,
		'concurrency' | 'keepUnprocessableMessages' | 'logMessageContent' | 'retryAttempts'
	>
	private readonly channel: ChannelWrapper
	private readonly handle: (event: Static<Schema>) => Promise<void>
	private readonly validate: (message: Record<string, unknown>) => Static<Schema>
	private consumerTag?: string
	private isManagingConsumer = false

	constructor(client: AmqpClient, { handler, schema, queue, channel, ...options }: ConsumerOptions<Schema>) {
		if (typeof queue === 'string') {
			this.queue = queue
		} else {
			this.queue = queue.name
			this.queueConfig = queue
		}
		this.channel = channel ?? client.createChannel({ name: this.queue })
		this.handle = handler
		this.options = {
			concurrency: options.concurrency,
			keepUnprocessableMessages: options.keepUnprocessableMessages ?? false,
			logMessageContent: options.logMessageContent ?? false,
			retryAttempts: options.retryAttempts ?? 0
		}
		this.validate = createValidationFunction(schema, { coerce: true })
	}

	async start() {
		if (this.consumerTag) {
			logger.warn(
				{
					amqp: { queue: this.queue }
				},
				`[AMQP] Subscription already started.`
			)
			return
		}

		if (this.isManagingConsumer) {
			logger.warn(
				{
					amqp: { queue: this.queue }
				},
				`[AMQP] Consumer is already starting or stopping.`
			)
			return
		}

		this.isManagingConsumer = true
		const { consumerTag } = await this.channel.consume(this.queue, this.consumeMessage.bind(this), {
			prefetch: this.options.concurrency
		})
		this.isManagingConsumer = false
		this.consumerTag = consumerTag

		logger.info(
			{
				amqp: {
					queue: this.queue,
					...this.options
				}
			},
			`[AMQP] Subscription configured.`
		)
	}

	async stop() {
		if (this.isManagingConsumer) {
			logger.warn(
				{
					amqp: { queue: this.queue }
				},
				`[AMQP] Consumer is already starting or stopping.`
			)
			return
		}
		if (this.consumerTag) {
			this.isManagingConsumer = true
			await this.channel.cancel(this.consumerTag)
			this.isManagingConsumer = false
			this.consumerTag = undefined
		}
	}

	async setConcurrency(concurrency: number) {
		await this.stop()
		this.options.concurrency = concurrency
		await this.start()
	}

	private parseMessageContent(
		message: ConsumeMessage,
		validate: (input: Record<string, unknown>) => Static<Schema>
	): Static<Schema> {
		try {
			const json = JSON.parse(message.content.toString('utf-8'))
			return validate(json)
		} catch (error) {
			if (error instanceof JsonSchemaValidationError) {
				throw AmqpParseMessageError.fromValidationError(error)
			}
			throw new AmqpParseMessageError('[AMQP] Fail to parse message.', {
				messageContent: message.content,
				originalError: error
			})
		}
	}

	private async publishUnprocessableMessage(message: ConsumeMessage, error: unknown) {
		const content = jsonToBuffer({ error, message })
		await this.channel.sendToQueue(getUnprocessableQueueName(this.queue), content)
	}

	/**
	 * Handle a message that failed, and return whether it can be acked: true once it is kept elsewhere
	 */
	private async handleError(message: ConsumeMessage, error: unknown, messageContent?: unknown): Promise<boolean> {
		const currentAttempt = getMessageRetryAttempt(message)
		const amqp = {
			queue: this.queue,
			message: {
				fields: message.fields,
				properties: message.properties,
				content: this.options.logMessageContent ? (messageContent ?? message.content) : undefined
			} as Pick<ConsumeMessage, 'fields' | 'properties'> & {
				content: Optional<unknown>
			},
			retry: {
				isEnabled: !!this.options.retryAttempts,
				attempt: currentAttempt,
				remainingAttempts: this.options.retryAttempts - currentAttempt
			}
		}

		if (error instanceof AmqpParseMessageError) {
			if (this.options.logMessageContent) {
				amqp.message.content = error.messageContent
			}
			logger.error({ amqp, error: error.toJSON() }, error.message)
			if (this.options.keepUnprocessableMessages) {
				await this.publishUnprocessableMessage(message, error)
			}
			return true
		}

		logger.error({ amqp, error }, `[AMQP] Message processing failed.`)

		// Without retry, the message is nacked: the queue settings of RabbitMQ decide what happens to it
		if (!amqp.retry.isEnabled) {
			return false
		}

		await this.channel.sendToQueue(
			amqp.retry.remainingAttempts > 0
				? getRetryAttemptQueueName(this.queue, currentAttempt + 1)
				: getRetryFailureQueueName(this.queue),
			message.content,
			getRetryPublishOptions(message, currentAttempt + 1)
		)
		return true
	}

	private async consumeMessage(message: ConsumeMessage | null): Promise<void> {
		if (!message) {
			return
		}
		let content: Buffer<ArrayBufferLike> | Static<Schema> = message.content
		try {
			content = this.parseMessageContent(message, this.validate)
			await this.handle(content)
			logger.info(
				{
					amqp: {
						queue: this.queue,
						message: {
							fields: message.fields,
							properties: message.properties,
							content: this.options.logMessageContent ? content : undefined
						}
					}
				},
				`[AMQP] Message processed.`
			)
			this.channel.ack(message)
		} catch (error) {
			try {
				const canAck = await this.handleError(message, error, content ?? message.content)
				return canAck ? this.channel.ack(message) : this.channel.nack(message)
			} catch (error) {
				logger.error({ error }, '[RabbitMQ] Failed during ack.')
				return this.channel.nack(message)
			}
		}
	}
}
