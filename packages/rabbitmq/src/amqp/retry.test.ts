import { describe, expect, test } from 'bun:test'
import {
	getRetryAttemptBinding,
	getRetryAttemptDelayInMilliseconds,
	getRetryAttemptQueueName,
	getRetryAttemptRoutingKey,
	getRetryExchangeConfig,
	getRetryFailureQueueName,
	getUnprocessableQueueName,
	isRetryQueue,
	RETRY_EXCHANGE
} from './retry'

describe('getRetryDelayInMilliseconds', () => {
	test.each([
		[1, 1000],
		[2, 16000],
		[3, 81000],
		[4, 256000]
	])('returns the retry delay of attempt #%i', async (attempt, delayInMilliseconds) => {
		expect(getRetryAttemptDelayInMilliseconds(attempt)).toBe(delayInMilliseconds)
	})

	test.each([-1, 0])('throws an error when the requested attempt is not valid (%i)', async (attempt) => {
		expect(() => getRetryAttemptDelayInMilliseconds(attempt)).toThrow(
			expect.objectContaining({ constructor: TypeError, message: 'Parameter "attempt" should be a positive integer.' })
		)
	})
})

describe('getRetryExchangeConfig', () => {
	test('returns the retry exchange config', async () => {
		expect(getRetryExchangeConfig()).toEqual({
			name: 'retry',
			type: 'topic'
		})
	})
})

describe('getRetryQueueName', () => {
	test('returns the retry queue name', async () => {
		expect(getRetryAttemptQueueName('sensor.measure-emitted', 1)).toBe('sensor.measure-emitted.retry-1')
	})
})

describe('getRetryFailureQueueName', () => {
	test('returns the retry failure queue name', async () => {
		expect(getRetryFailureQueueName('test-queue')).toBe(`test-queue.retry-failure`)
	})
})

describe('getRetryAttemptRoutingKey()', () => {
	test('returns the retry routing key for any attempt', async () => {
		expect(getRetryAttemptRoutingKey('sensor.measure-emitted')).toBe('retry.sensor.measure-emitted.retry-attempt.*')
	})
	test('returns the retry routing key for a specific attempt', async () => {
		expect(getRetryAttemptRoutingKey('sensor.measure-emitted', 1)).toBe('retry.sensor.measure-emitted.retry-attempt.1')
	})
})

describe('getRetryBinding()', () => {
	test('returns the retry binding', async () => {
		expect(getRetryAttemptBinding('sensor.measure-emitted')).toEqual({
			exchange: RETRY_EXCHANGE,
			routingKey: getRetryAttemptRoutingKey('sensor.measure-emitted')
		})
	})
})

describe('isRetryQueue()', () => {
	test.each(['orders.retry-1', 'orders.retry-12', 'orders.retry-failure'])('is true for %p', (queue) => {
		expect(isRetryQueue(queue)).toBe(true)
	})

	test.each(['orders', 'orders.unprocessable', 'retry-1'])('is false for %p', (queue) => {
		expect(isRetryQueue(queue)).toBe(false)
	})
})

describe('getUnprocessableQueueName()', () => {
	test('returns the unprocessable queue name', () => {
		expect(getUnprocessableQueueName('test-queue')).toBe('test-queue.unprocessable')
	})
})
