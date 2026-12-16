import { BaseError, InternalServerError } from '@package/errors'
import type {
	FastifyError,
	FastifyInstance,
	FastifyPluginAsync,
	FastifyReply,
	FastifyRequest,
	preParsingHookHandler
} from 'fastify'
import plugin from 'fastify-plugin'

/**
 * Errors emitted by the request payload stream, such as an upload aborted by the client or a decompression failure.
 * Fastify answers them with a 400 status code but no `FST_` code: they are recorded here to be told apart.
 */
const payloadStreamErrors = new WeakSet<Error>()

/** Records the errors of the stream that Fastify reads the body from: the stream returned by the last preParsing hook */
const recordPayloadStreamErrors: preParsingHookHandler = async (_request, _reply, payload) => {
	payload.on('error', (error: Error) => payloadStreamErrors.add(error))
	return payload
}

/**
 * Errors produced by Fastify (`FST_` codes) about the request, such as a validation error, and errors of the request
 * payload stream.
 * Any other error may carry a status code, such as an HTTP client error about an upstream call: it stays internal.
 */
const isFastifyClientError = (error: FastifyError): boolean =>
	(error.code?.startsWith('FST_') === true || payloadStreamErrors.has(error)) &&
	error.statusCode !== undefined &&
	error.statusCode >= 400 &&
	error.statusCode < 500

/**
 * The request fields that the error log carries.
 * The whole request must not be logged: its headers (cookies, authorization) and raw headers hold credentials, and so
 * can its query string (an OAuth code, an invitation token). `path` is the route, as in the request context.
 */
const serializeRequest = (request: FastifyRequest) => ({
	id: request.id,
	method: request.method,
	path: request.routeOptions.url,
	url: request.url.split('?')[0]
})

export const fastifyErrorHandler: FastifyPluginAsync = plugin(
	async (app: FastifyInstance): Promise<void> => {
		// Route preParsing hooks run after the application ones: appending this hook makes it see the stream that Fastify reads
		app.addHook('onRoute', (routeOptions) => {
			const preParsing = routeOptions.preParsing ?? []
			routeOptions.preParsing = [...(Array.isArray(preParsing) ? preParsing : [preParsing]), recordPayloadStreamErrors]
		})

		app.setErrorHandler(async (error: FastifyError, request: FastifyRequest, reply: FastifyReply) => {
			// Expected errors (4xx) are logged with the response by fastifyRequestLogger: only log the others
			const isExpected = (error instanceof BaseError && error.statusCode < 500) || isFastifyClientError(error)
			if (!isExpected) {
				app.log.error({ error, request: serializeRequest(request) }, 'Unhandled error')
			}

			if (error instanceof BaseError) {
				reply.statusCode = error.statusCode
				// A client error (4xx) body is the API contract: keep its context
				if (error.statusCode < 500) {
					return error.toJSON()
				}
				// A server error context (path, URL, variable name…) is internal: only its code reaches the client
				return { statusCode: error.statusCode, code: error.code, message: 'Internal server error' }
			}

			// A payload stream error may also come from a stream of an application preParsing hook that failed for a
			// server-side reason (an internal service, a storage): its message and code may be internal, only its status code
			// reaches the client
			if (payloadStreamErrors.has(error) && isFastifyClientError(error)) {
				reply.statusCode = error.statusCode as number
				return { statusCode: reply.statusCode, code: 'INVALID_REQUEST_PAYLOAD', message: 'Invalid request payload' }
			}

			// Fastify client errors (validation, unsupported media type…) describe the request: keep them
			if (isFastifyClientError(error)) {
				return reply.send(error)
			}

			// Any other error is internal: its message must not reach the client
			const internalError = new InternalServerError('Internal server error')
			reply.statusCode = internalError.statusCode
			return internalError.toJSON()
		})
	},
	{
		fastify: '5.x'
	}
)
