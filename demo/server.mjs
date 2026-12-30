// A small shop with a bug: an expired coupon breaks the page. FIXED=1 serves it without the bug.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';

export function startDemo({ port = 4173, fixed = false } = {}) {
	const state = { apiCalls: 0 };
	const server = createServer(async (req, res) => {
		const url = new URL(req.url, 'http://localhost');
		const json = data => {
			state.apiCalls++;
			res.setHeader('content-type', 'application/json').end(JSON.stringify(data));
		};
		if (url.pathname === '/api/mugs') {
			return json({
				sessionToken: 'server-secret-98765',
				mugs: [
					{ name: 'Morning mug', price: 12, icon: '☕' },
					{ name: 'Tea bowl', price: 18, icon: '🍵' },
					{ name: 'Travel cup', price: 24, icon: '🥤' },
				],
			});
		}
		if (url.pathname === '/api/coupon') return json({ discount: url.searchParams.get('code') === 'MUG5' ? { amount: 5 } : null });
		if (url.pathname !== '/') return res.writeHead(404).end();
		let html = await readFile(new URL('index.html', import.meta.url), 'utf8');
		if (fixed) html = html.replace('total -= discount.amount;', 'total -= discount?.amount ?? 0;');
		res.setHeader('content-type', 'text/html; charset=utf-8').end(html);
	});
	return new Promise((resolve, reject) => {
		server.on('error', reject).listen(port, 'localhost', () =>
			resolve({ state, url: `http://localhost:${server.address().port}/`, close: () => new Promise(done => server.close(done).closeAllConnections()) })
		);
	});
}

if (process.argv[1] === import.meta.filename) {
	const { url } = await startDemo({ port: Number(process.env.PORT) || 4173, fixed: process.env.FIXED === '1' });
	console.log(`Mug Shop: ${url}\nAdd a mug, then apply the coupon SUMMER.`);
}
