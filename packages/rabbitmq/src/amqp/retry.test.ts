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
	])('should return retry delay as a number attempt #%i', async (attempt, delayInMilliseconds) => {
		expect(getRetryAttemptDelayInMilliseconds(attempt)).toBe(delayInMilliseconds)
	})

	test.each([-1, 0])('should throw an error when requested attempt is not valid (%i)', async (attempt) => {
		expect(() => getRetryAttemptDelayInMilliseconds(attempt)).toThrow(
			expect.objectContaining({ constructor: TypeError, message: 'Parameter "attempt" should be a positive integer.' })
		)
	})
})

describe('getRetryExchangeConfig', () => {
	test('should return retry exchange config', async () => {
		expect(getRetryExchangeConfig()).toEqual({
			name: 'retry',
			type: 'topic'
		})
	})
})

describe('getRetryQueueName', () => {
	test('should return retry queue name', async () => {
		expect(getRetryAttemptQueueName('sensor.measure-emitted', 1)).toBe('sensor.measure-emitted.retry-1')
	})
})

describe('getRetryFailureQueueName', () => {
	test('should return retry queue name', async () => {
		expect(getRetryFailureQueueName('test-queue')).toBe(`test-queue.retry-failure`)
	})
})

describe('getRetryAttemptRoutingKey()', () => {
	test('should return retry routing key for a any attempt', async () => {
		expect(getRetryAttemptRoutingKey('sensor.measure-emitted')).toBe('retry.sensor.measure-emitted.retry-attempt.*')
	})
	test('should return retry routing key for a specific attempt', async () => {
		expect(getRetryAttemptRoutingKey('sensor.measure-emitted', 1)).toBe('retry.sensor.measure-emitted.retry-attempt.1')
	})
})

describe('getRetryBinding()', () => {
	test('should return retry binding', async () => {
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
	test('should return the unprocessable queue name', () => {
		expect(getUnprocessableQueueName('test-queue')).toBe('test-queue.unprocessable')
	})
})
