import { expect } from 'chai';
import 'mocha';

import express from 'express';
import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { metrics } from '../src/index.ts';

describe('API metrics for bytes read and written', () => {
	const app = metrics.collectAPIMetrics(express());
	// respond with the client's port, to show whether the connection was reused
	app.use(express.json()).post('/port', (req, res) => {
		res.send(String(req.socket.remotePort));
	});

	// a single kept-alive socket, so consecutive requests share a connection
	const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
	let server: http.Server;
	let url: string;

	before(async () => {
		server = app.listen(0, '127.0.0.1');
		await once(server, 'listening');
		url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/port`;
	});

	after(() => {
		agent.destroy();
		server.close();
	});

	beforeEach(() => {
		metrics.reset();
	});

	const post = () =>
		new Promise<string>((resolve, reject) => {
			http
				.request(
					url,
					{
						method: 'POST',
						agent,
						headers: { 'Content-Type': 'application/json' },
					},
					(res) => {
						let body = '';
						res.setEncoding('utf8');
						res.on('data', (chunk) => {
							body += chunk;
						});
						res.on('end', () => {
							resolve(body);
						});
					},
				)
				.on('error', reject)
				.end('{"hello":"world"}');
		});

	const sum = (output: string, name: string) =>
		Number(output.match(new RegExp(`^${name}_sum{[^}]*} (\\d+)$`, 'm'))?.[1]);

	it('should only count the bytes of each request on a reused connection', async () => {
		const firstPort = await post();
		let output = await metrics.output();
		const read = sum(output, 'api_bytes_read');
		const written = sum(output, 'api_bytes_written');
		expect(read).to.be.greaterThan(0);
		expect(written).to.be.greaterThan(0);

		// an identical request on the same connection
		expect(await post()).to.equal(firstPort);
		output = await metrics.output();
		expect(sum(output, 'api_bytes_read')).to.equal(read * 2);
		expect(sum(output, 'api_bytes_written')).to.equal(written * 2);
	});
});
