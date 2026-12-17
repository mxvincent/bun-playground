import { describe, expect, test } from 'bun:test'
import { pino } from 'pino'
import { getAmqpConnectionUrl, getManagementApiAuthorizationHeader, getManagementApiConfigUrl } from './config'
import type { AmqpConfig } from './schemas/config'

const config: AmqpConfig = {
	connection: {
		host: 'rabbitmq.local',
		port: 5672,
		vhost: 'test-vhost',
		username: 'test-user',
		password: 'test-pass',
		timeoutInSeconds: 60
	},
	managementApi: {
		url: 'https://rabbitmq-management.local'
	},
	logger: pino({ level: 'silent' }),
	features: {
		messageProcessingRetry: false
	}
}
describe('RabbitMQ config', () => {
	test('returns the amqp connection URL', () => {
		expect(getAmqpConnectionUrl(config)).toEqual('amqp://test-user:test-pass@rabbitmq.local:5672/test-vhost')
	})

	test('encodes the credentials and the vhost of the amqp connection URL', () => {
		const connection = { ...config.connection, username: 'us@r', password: 'p@ss/w', vhost: '/' }
		expect(getAmqpConnectionUrl({ ...config, connection })).toEqual('amqp://us%40r:p%40ss%2Fw@rabbitmq.local:5672/%2F')
	})

	test('returns the management API URL', () => {
		expect(getManagementApiConfigUrl(config)).toBe('https://rabbitmq-management.local')
	})

	test('returns the management API authorization header', async () => {
		expect(getManagementApiAuthorizationHeader(config)).toBe('Basic dGVzdC11c2VyOnRlc3QtcGFzcw==')
	})
})
