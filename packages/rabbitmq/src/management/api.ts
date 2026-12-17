import { randomUUID } from 'node:crypto'
import { invariant } from '@package/core'
import { getManagementApiAuthorizationHeader, getManagementApiConfigUrl } from '../config/config'
import type { AmqpConfig } from '../config/schemas'
import { RabbitMQManagementAPIError } from '../errors/rabbitmq-management-api-error'
import type { TopicBinding } from '../topology/types'
import type { ManagementApiQueue, ManagementApiQueueBinding } from './types'

export class RabbitMQManagementAPI {
	readonly config: AmqpConfig
	constructor(config: AmqpConfig) {
		this.config = config
	}

	private get apiBaseUrl() {
		return getManagementApiConfigUrl(this.config)
	}

	private get encodedVhost() {
		return encodeURIComponent(this.config.connection.vhost)
	}

	async listQueues(): Promise<ManagementApiQueue[]> {
		const url = `${this.apiBaseUrl}/api/queues/${this.encodedVhost}`
		const response = await fetch(url, {
			headers: new Headers({
				Authorization: getManagementApiAuthorizationHeader(this.config)
			})
		})
		if (response.status !== 200) {
			throw new RabbitMQManagementAPIError('[RabbitMQ] List queues query failed.', {
				requestUrl: url,
				responseStatus: response.status,
				responseStatusText: response.statusText
			})
		}
		return (await response.json()) as Array<ManagementApiQueue>
	}

	async getQueue(name: string): Promise<ManagementApiQueue | null> {
		const url = `${this.apiBaseUrl}/api/queues/${this.encodedVhost}/${encodeURIComponent(name)}`
		const response = await fetch(url, {
			headers: new Headers({
				Authorization: getManagementApiAuthorizationHeader(this.config)
			})
		})
		switch (response.status) {
			case 404:
				return null
			case 200:
				return (await response.json()) as ManagementApiQueue
			default:
				throw new RabbitMQManagementAPIError(`Unexpected response status ${response.status} for ${url}.`, {
					requestUrl: url,
					responseStatus: response.status,
					responseStatusText: response.statusText
				})
		}
	}

	async listQueueBindings(queue: string): Promise<TopicBinding[]> {
		const url = `${this.apiBaseUrl}/api/queues/${this.encodedVhost}/${encodeURIComponent(queue)}/bindings`
		const response = await fetch(url, {
			headers: new Headers({
				Authorization: getManagementApiAuthorizationHeader(this.config)
			})
		})
		if (response.status !== 200) {
			throw new RabbitMQManagementAPIError('[RabbitMQ] List queue bindings query failed.', {
				requestUrl: url,
				responseStatus: response.status,
				responseStatusText: response.statusText
			})
		}
		const apiResponse = (await response.json()) as Array<ManagementApiQueueBinding>
		return apiResponse
			.filter((item) => item.source.length && item.destination_type === 'queue')
			.map((item) => ({
				exchange: item.source,
				routingKey: item.routing_key
			}))
	}

	async getQueueOrFail(name: string): Promise<ManagementApiQueue> {
		const queue = await this.getQueue(name)
		return invariant(queue, `Queue ${name} not found.`)
	}

	async listShovels(): Promise<Record<string, unknown>[]> {
		const url = `${this.apiBaseUrl}/api/parameters/shovel/${this.encodedVhost}`
		const response = await fetch(url, {
			headers: new Headers({
				Authorization: getManagementApiAuthorizationHeader(this.config),
				'Content-Type': 'application/json'
			})
		})
		if (response.status !== 200) {
			throw new RabbitMQManagementAPIError('[RabbitMQ] List shovels query failed.', {
				requestUrl: url,
				responseStatus: response.status,
				responseStatusText: response.statusText
			})
		}
		return (await response.json()) as Record<string, unknown>[]
	}

	async putShovel(options: { sourceQueue: string; destinationQueue: string; prefetchCount?: number }) {
		const { vhost } = this.config.connection
		const id = randomUUID()
		const uri = `amqp:///${encodeURIComponent(vhost)}`
		const value = {
			'src-uri': uri,
			'src-queue': options.sourceQueue,
			'src-protocol': 'amqp091',
			'src-prefetch-count': options.prefetchCount ?? 1000,
			'src-delete-after': 'queue-length',
			'dest-protocol': 'amqp091',
			'dest-uri': uri,
			'dest-add-forward-headers': false,
			'ack-mode': 'on-confirm',
			'dest-queue': options.destinationQueue,
			'src-consumer-args': {}
		}
		const url = `${this.apiBaseUrl}/api/parameters/shovel/${encodeURIComponent(vhost)}/${id}`
		const response = await fetch(url, {
			method: 'PUT',
			body: JSON.stringify({ value }),
			headers: new Headers({
				Authorization: getManagementApiAuthorizationHeader(this.config),
				'Content-Type': 'application/json'
			})
		})
		// A shovel that is not created never drains its source queue: moveMessages would wait forever
		if (!response.ok) {
			throw new RabbitMQManagementAPIError('[RabbitMQ] Create shovel query failed.', {
				requestUrl: url,
				responseStatus: response.status,
				responseStatusText: response.statusText
			})
		}
		return { id, value }
	}

	async deleteShovel(id: string) {
		const { vhost } = this.config.connection
		const url = `${this.apiBaseUrl}/api/parameters/shovel/${encodeURIComponent(vhost)}/${id}`
		const response = await fetch(url, {
			method: 'DELETE',
			headers: new Headers({
				Authorization: getManagementApiAuthorizationHeader(this.config),
				'Content-Type': 'application/json'
			})
		})
		if (!response.ok) {
			throw new RabbitMQManagementAPIError('[RabbitMQ] Delete shovel query failed.', {
				requestUrl: url,
				responseStatus: response.status,
				responseStatusText: response.statusText
			})
		}
	}
}
