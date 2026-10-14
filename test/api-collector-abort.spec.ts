import { expect } from 'chai';
import 'mocha';

import express from 'express';
import { once } from 'node:events';
import type { Server } from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

import { metrics } from '../src/index.ts';

describe('API metrics for aborted requests', () => {
	const app = metrics.collectAPIMetrics(express());
	// don't log the body parser's "request aborted" errors
	app.set('env', 'test');
	app
		.use(express.json())
		.all('/slow', (_req, res) => {
			setTimeout(() => {
				if (!res.destroyed) {
					res.send('done');
				}
			}, 200);
		})
		.get('/partial', (_req, res) => {
			res.writeHead(200, { 'Content-Type': 'text/plain' });
			res.write('partial');
			setTimeout(() => {
				if (!res.destroyed) {
					res.end('rest');
				}
			}, 200);
		});

	let server: Server;
	let port: number;

	before(async () => {
		server = app.listen(0, '127.0.0.1');
		await once(server, 'listening');
		port = (server.address() as AddressInfo).port;
	});

	after(() => {
		server.close();
	});

	beforeEach(() => {
		metrics.reset();
	});

	// send a raw request and disconnect before the response has been sent
	const sendAndDisconnect = async (request: string) => {
		const socket = net.connect(port, '127.0.0.1');
		await once(socket, 'connect');
		socket.write(request);
		await sleep(50);
		socket.destroy();
		// give the server a moment to notice the disconnect
		await sleep(50);
	};

	const latencyCounts = async () =>
		(await metrics.output())
			.split('\n')
			.filter((line) => line.startsWith('api_latency_milliseconds_count'));

	it('should label a request whose response was sent as completed', async () => {
		const res = await fetch(`http://127.0.0.1:${port}/slow`);
		await res.text();
		expect(await latencyCounts()).to.eql([
			'api_latency_milliseconds_count{state="completed",statusCode="200"} 1',
		]);
	});

	it('should label a GET aborted before responding as aborted', async () => {
		await sendAndDisconnect('GET /slow HTTP/1.1\r\nHost: localhost\r\n\r\n');
		expect(await latencyCounts()).to.eql([
			'api_latency_milliseconds_count{state="aborted",statusCode=""} 1',
		]);
	});

	it('should label a POST aborted after its body was received as aborted', async () => {
		const body = '{"hello":"world"}';
		await sendAndDisconnect(
			'POST /slow HTTP/1.1\r\nHost: localhost\r\n' +
				`Content-Type: application/json\r\nContent-Length: ${body.length}\r\n\r\n` +
				body,
		);
		expect(await latencyCounts()).to.eql([
			'api_latency_milliseconds_count{state="aborted",statusCode=""} 1',
		]);
	});

	it('should label a POST aborted while uploading its body as aborted', async () => {
		await sendAndDisconnect(
			'POST /slow HTTP/1.1\r\nHost: localhost\r\n' +
				'Content-Type: application/json\r\nContent-Length: 100\r\n\r\n{"hello"',
		);
		expect(await latencyCounts()).to.eql([
			'api_latency_milliseconds_count{state="aborted",statusCode=""} 1',
		]);
	});

	it('should keep the status code of a response aborted part way through', async () => {
		await sendAndDisconnect('GET /partial HTTP/1.1\r\nHost: localhost\r\n\r\n');
		expect(await latencyCounts()).to.eql([
			'api_latency_milliseconds_count{state="aborted",statusCode="200"} 1',
		]);
	});
});
