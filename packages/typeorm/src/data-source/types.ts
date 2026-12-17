export type PostgresConfig = {
	host: string
	port: number
	database: string
	username: string
	password: string
}

export type PostgresConnectionUriOptions = {
	username: string
	password: string
	host?: string
	port?: number
	database?: string
}
