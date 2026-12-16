import { afterAll, afterEach, beforeEach, describe, expect, it, mock, spyOn, test } from 'bun:test'
import { invariant, jsonToBuffer } from '@package/core'
import { logger } from '@package/telemetry'
import type { ConsumeMessage, Options } from 'amqplib'
import { createFakeMessage, createMeasureMessageContent, MeasureMessageSchema } from '#test-helpers/message'
import { Consumer } from './consumer'
import { RETRY_ATTEMPTS_HEADER } from './retry'

const loggerInfoSpy = spyOn(logger, 'info')
const loggerWarnSpy = spyOn(logger, 'warn')
const loggerErrorSpy = spyOn(logger, 'error')

afterAll(() => {
	mock.restore()
})

const mockChannel = {
	consume: mock(() => Promise.resolve({ consumerTag: 'amq.ctag-test' })),
	cancel: mock(() => Promise.resolve()),
	ack: mock(),
	nack: mock(),
	sendToQueue: mock((_queue: string, _content: Buffer, _options?: Options.Publish) => Promise.resolve())
}

const mockClient = {
	createChannel: mock(() => mockChannel)
}

const queue = 'test-queue'

const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'
const CORRELATION_ID = '0f5c0d2e-3c1a-4a7e-9a52-6a1b8f3d9e21'
const MESSAGE_ID = 'b3b8f4c6-1d2e-4f5a-8b9c-0d1e2f3a4b5c'
const TIMESTAMP = 1765900000

const handler = mock(() => Promise.resolve())

let consumer: Consumer<typeof MeasureMessageSchema>

function clearAllMocks() {
	loggerInfoSpy.mockClear()
	loggerWarnSpy.mockClear()
	loggerErrorSpy.mockClear()

	mockChannel.consume.mockClear()
	mockChannel.cancel.mockClear()
	mockChannel.ack.mockClear()
	mockChannel.nack.mockClear()
	mockChannel.sendToQueue.mockClear()

	mockClient.createChannel.mockClear()

	handler.mockClear()
}

beforeEach(() => {
	clearAllMocks()

	consumer = new Consumer(mockClient as never, {
		queue,
		schema: MeasureMessageSchema,
		handler,
		concurrency: 10,
		retryAttempts: 2,
		keepUnprocessableMessages: true,
		logMessageContent: true
	})
})

describe('Consumer.start()', () => {
	it('should start consumer', async () => {
		await consumer.start()

		expect(mockClient.createChannel).toHaveBeenCalledWith({ name: queue })

		expect(mockChannel.consume).toHaveBeenCalledTimes(1)
		expect(mockChannel.consume).toHaveBeenCalledWith(
			queue,
			expect.any(Function),
			expect.objectContaining({ prefetch: 10 })
		)

		expect(loggerInfoSpy).toHaveBeenCalledWith(
			{
				amqp: {
					concurrency: 10,
					keepUnprocessableMessages: true,
					logMessageContent: true,
					queue: 'test-queue',
					retryAttempts: 2
				}
			},
			'[AMQP] Subscription configured.'
		)
	})

	it('should not start if already started', async () => {
		await consumer.start()
		await consumer.start()

		expect(mockChannel.consume).toHaveBeenCalledTimes(1)
		expect(loggerWarnSpy).toHaveBeenCalledWith(
			expect.anything(),
			expect.stringContaining('Subscription already started')
		)
	})
})

describe('Consumer.setConcurrency()', () => {
	it('should update prefetch count and restart subscription', async () => {
		await consumer.start()
		clearAllMocks()

		await consumer.setConcurrency(20)

		expect(mockChannel.cancel).toHaveBeenCalledTimes(1)
		expect(mockChannel.consume).toHaveBeenCalledTimes(1)
		expect(mockChannel.consume).toHaveBeenCalledWith(
			queue,
			expect.anything(),
			expect.objectContaining({ prefetch: 20 })
		)
	})
})

describe('Consumer.stop()', () => {
	it('should cancel subscription if running', async () => {
		await consumer.start()
		await consumer.stop()

		expect(mockChannel.cancel).toHaveBeenCalledWith('amq.ctag-test')
	})

	it('should do nothing if not running', async () => {
		await consumer.stop()

		expect(mockChannel.cancel).not.toHaveBeenCalled()
	})
})

describe('Consumer.consumeMessage()', () => {
	beforeEach(async () => {
		await consumer.start()
	})

	const sendMessage = async (message: ConsumeMessage | null) => {
		const callback = invariant(mockChannel.consume.mock.lastCall?.at(1)) as never as (
			message: ConsumeMessage | null
		) => Promise<void>
		await callback(message)
	}

	it('should process valid message successfully', async () => {
		const content = createMeasureMessageContent()
		const message = createFakeMessage(jsonToBuffer(content))

		await sendMessage(message)

		expect(handler).toHaveBeenCalledWith(content)
		expect(mockChannel.ack).toHaveBeenCalledWith(message)
		expect(loggerInfoSpy).toHaveBeenCalledWith(
			expect.objectContaining({
				amqp: expect.objectContaining({
					queue: 'test-queue',
					message: {
						fields: message.fields,
						properties: message.properties,
						content
					}
				})
			}),
			'[AMQP] Message processed.'
		)
	})

	it('should ignore null messages', async () => {
		await sendMessage(null)

		expect(handler).not.toHaveBeenCalled()
		expect(mockChannel.ack).toHaveBeenCalledTimes(0)
	})
})

describe('Consumer retry on handler failure', () => {
	const sendMessage = async (message: ConsumeMessage) => {
		const callback = invariant(mockChannel.consume.mock.lastCall?.at(1)) as never as (
			message: ConsumeMessage
		) => Promise<void>
		await callback(message)
	}

	const failingMessage = (attempt?: number) => {
		const message = createFakeMessage(jsonToBuffer(createMeasureMessageContent()))
		message.properties.headers = attempt === undefined ? {} : { [RETRY_ATTEMPTS_HEADER]: attempt }
		return message
	}

	beforeEach(async () => {
		handler.mockImplementation(() => Promise.reject(new Error('failure')))
		await consumer.start()
	})

	afterEach(() => {
		handler.mockImplementation(() => Promise.resolve())
	})

	test.each([
		[undefined, 'test-queue.retry-1', 1],
		[1, 'test-queue.retry-2', 2],
		[2, 'test-queue.retry-failure', 3]
	])('after attempt %p, sends the message to %p with the attempt header %p', async (attempt, retryQueue, nextAttempt) => {
		const message = failingMessage(attempt)
		await sendMessage(message)
		expect(mockChannel.sendToQueue).toHaveBeenCalledWith(
			retryQueue,
			message.content,
			expect.objectContaining({ headers: { [RETRY_ATTEMPTS_HEADER]: nextAttempt } })
		)
	})

	test('keeps the properties and the headers of the failed message in the retried message', async () => {
		const message = createFakeMessage(jsonToBuffer(createMeasureMessageContent()), {
			contentType: 'application/json',
			contentEncoding: 'utf-8',
			headers: { traceparent: TRACEPARENT, [RETRY_ATTEMPTS_HEADER]: 1 },
			deliveryMode: 2,
			priority: 5,
			correlationId: CORRELATION_ID,
			replyTo: 'reply-queue',
			messageId: MESSAGE_ID,
			timestamp: TIMESTAMP,
			type: 'measure-emitted',
			appId: 'sensor-app'
		})
		await sendMessage(message)
		expect(mockChannel.sendToQueue.mock.calls).toStrictEqual([
			[
				'test-queue.retry-2',
				message.content,
				{
					contentType: 'application/json',
					contentEncoding: 'utf-8',
					headers: { traceparent: TRACEPARENT, [RETRY_ATTEMPTS_HEADER]: 2 },
					deliveryMode: 2,
					priority: 5,
					correlationId: CORRELATION_ID,
					replyTo: 'reply-queue',
					messageId: MESSAGE_ID,
					timestamp: TIMESTAMP,
					type: 'measure-emitted',
					appId: 'sensor-app'
				}
			]
		])
	})

	test('leaves out the user id, the cluster id and the expiration of the failed message', async () => {
		const message = createFakeMessage(jsonToBuffer(createMeasureMessageContent()), {
			userId: 'publisher',
			clusterId: 'cluster',
			expiration: '60000'
		})
		await sendMessage(message)
		const options = invariant(mockChannel.sendToQueue.mock.lastCall?.[2])
		expect(['userId' in options, 'clusterId' in options, 'expiration' in options]).toStrictEqual([false, false, false])
	})

	test('leaves out the CC and BCC headers of the failed message', async () => {
		const message = createFakeMessage(jsonToBuffer(createMeasureMessageContent()), {
			headers: { traceparent: TRACEPARENT, CC: ['orders.audit'], BCC: ['orders.archive'] }
		})
		await sendMessage(message)
		expect(mockChannel.sendToQueue.mock.lastCall?.[2]?.headers).toStrictEqual({
			traceparent: TRACEPARENT,
			[RETRY_ATTEMPTS_HEADER]: 1
		})
	})

	test('acks the failed message once it is sent to a retry queue', async () => {
		const calls: string[] = []
		mockChannel.sendToQueue.mockImplementationOnce(() => {
			calls.push('sendToQueue')
			return Promise.resolve()
		})
		mockChannel.ack.mockImplementationOnce(() => {
			calls.push('ack')
		})
		const message = failingMessage()
		await sendMessage(message)
		expect(calls).toStrictEqual(['sendToQueue', 'ack'])
		expect(mockChannel.ack).toHaveBeenCalledWith(message)
	})

	test('nacks the failed message instead of retrying it when retry attempts are disabled', async () => {
		const withoutRetry = new Consumer(mockClient as never, {
			queue,
			schema: MeasureMessageSchema,
			handler,
			concurrency: 1,
			retryAttempts: 0,
			keepUnprocessableMessages: false,
			logMessageContent: false
		})
		await withoutRetry.start()
		const message = failingMessage()
		await sendMessage(message)
		expect([mockChannel.sendToQueue.mock.calls, mockChannel.ack.mock.calls, mockChannel.nack.mock.calls]).toStrictEqual(
			[[], [], [[message]]]
		)
	})
})

describe('Consumer with an unprocessable message', () => {
	const sendMessage = async (message: ConsumeMessage) => {
		const callback = invariant(mockChannel.consume.mock.lastCall?.at(1)) as never as (
			message: ConsumeMessage
		) => Promise<void>
		await callback(message)
	}

	const invalidMessage = () => createFakeMessage(jsonToBuffer({ value: 12 }))

	it('sends it to the unprocessable queue of the consumed queue', async () => {
		await consumer.start()
		await sendMessage(invalidMessage())
		expect(mockChannel.sendToQueue).toHaveBeenCalledWith('test-queue.unprocessable', expect.any(Buffer))
	})

	it('acks it without calling the handler', async () => {
		await consumer.start()
		const message = invalidMessage()
		await sendMessage(message)
		expect([handler.mock.calls.length, mockChannel.ack.mock.lastCall]).toStrictEqual([0, [message]])
	})

	it('does not keep it when keepUnprocessableMessages is disabled', async () => {
		const withoutKeep = new Consumer(mockClient as never, {
			queue,
			schema: MeasureMessageSchema,
			handler,
			concurrency: 1,
			retryAttempts: 2,
			keepUnprocessableMessages: false,
			logMessageContent: false
		})
		await withoutKeep.start()
		await sendMessage(invalidMessage())
		expect(mockChannel.sendToQueue).not.toHaveBeenCalled()
	})
})

describe('Consumer error log of a failed message', () => {
	const measureContent = createMeasureMessageContent()
	const invalidContent = { value: 12 }

	afterEach(() => {
		handler.mockImplementation(() => Promise.resolve())
	})

	test.each<{ description: string; isHandlerFailing: boolean; logMessageContent: boolean; loggedContent: unknown }>([
		{
			description: 'a handler failure with logMessageContent enabled logs the content',
			isHandlerFailing: true,
			logMessageContent: true,
			loggedContent: measureContent
		},
		{
			description: 'a handler failure with logMessageContent disabled leaves the content out',
			isHandlerFailing: true,
			logMessageContent: false,
			loggedContent: undefined
		},
		{
			description: 'an unprocessable message with logMessageContent enabled logs the content',
			isHandlerFailing: false,
			logMessageContent: true,
			loggedContent: invalidContent
		},
		{
			description: 'an unprocessable message with logMessageContent disabled leaves the content out',
			isHandlerFailing: false,
			logMessageContent: false,
			loggedContent: undefined
		}
	])('$description', async ({ isHandlerFailing, logMessageContent, loggedContent }) => {
		if (isHandlerFailing) {
			handler.mockImplementation(() => Promise.reject(new Error('failure')))
		}
		const subject = new Consumer(mockClient as never, {
			queue,
			schema: MeasureMessageSchema,
			handler,
			concurrency: 1,
			retryAttempts: 2,
			keepUnprocessableMessages: false,
			logMessageContent
		})
		await subject.start()
		const callback = invariant(mockChannel.consume.mock.lastCall?.at(1)) as never as (
			message: ConsumeMessage
		) => Promise<void>
		await callback(createFakeMessage(jsonToBuffer(isHandlerFailing ? measureContent : invalidContent)))
		const [log] = invariant(loggerErrorSpy.mock.lastCall) as [{ amqp: { message: { content: unknown } } }]
		expect(log.amqp.message.content).toStrictEqual(loggedContent)
	})
})
