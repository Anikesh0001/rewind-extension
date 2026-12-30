export function startDemo(options?: { port?: number; fixed?: boolean }): Promise<{
	state: { apiCalls: number };
	url: string;
	close(): Promise<void>;
}>;
