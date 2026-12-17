import { afterAll, beforeAll, beforeEach, expect, mock, spyOn, test } from 'bun:test'
import { logger } from '@package/telemetry'
import Fastify from 'fastify'
import { fastifyRequestContext } from './request-context'
import { fastifyRequestLogger } from './request-logger'

const requestLogger = { info: mock(), warn: mock(), error: mock() }
const childSpy = spyOn(logger, 'child').mockReturnValue(requestLogger as never)

const app = Fastify()

beforeAll(async () => {
	await app.register(fastifyRequestContext)
	await app.register(fastifyRequestLogger)
	app.get('/status/:code', async (request, reply) =>
		reply.code(Number((request.params as { code: string }).code)).send()
	)
	await app.ready()
})

beforeEach(() => {
	for (const log of Object.values(requestLogger)) {
		log.mockClear()
	}
})

afterAll(async () => {
	childSpy.mockRestore()
	await app.close()
})

test('logs the start of a request', async () => {
	await app.inject({ url: '/status/200' })
	expect(requestLogger.info).toHaveBeenCalledWith(expect.anything(), 'Request started')
})

test('logs the actor set by a hook registered after the logger plugin', async () => {
	const authenticatedApp = Fastify()
	await authenticatedApp.register(fastifyRequestContext)
	await authenticatedApp.register(fastifyRequestLogger)
	authenticatedApp.decorateRequest('actor', null)
	authenticatedApp.addHook('onRequest', async (request) => {
		request.actor = { type: 'service', id: 'billing' }
	})
	authenticatedApp.get('/actor', async () => 'ok')
	await authenticatedApp.inject({ url: '/actor' })
	await authenticatedApp.close()
	expect(requestLogger.info).toHaveBeenCalledWith(
		expect.objectContaining({ actor: { type: 'service', id: 'billing' } }),
		'Request started'
	)
})

test.each([
	[200, 'info'],
	[404, 'warn'],
	[500, 'error']
] as const)('logs a %p response at the %s level', async (code, level) => {
	await app.inject({ url: `/status/${code}` })
	expect(requestLogger[level]).toHaveBeenCalledWith(
		expect.objectContaining({ response: expect.objectContaining({ statusCode: code }) }),
		'Request completed'
	)
})
