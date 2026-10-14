import chai, { expect } from 'chai';
import chaiHttp from 'chai-http';
import 'mocha';

import express from 'express';

import { metrics } from '../src/index.ts';
import type { AuthTestFunc } from '../src/types.ts';

chai.use(chaiHttp);

describe('requestHandler', () => {
	beforeEach(() => {
		metrics.clear();
	});

	const scrape = (handler: express.Handler) =>
		chai.request(express().use('/metrics', handler)).get('/metrics');

	it('should serve the metrics with the registry content type', async () => {
		metrics.gauge('request_handler_gauge', 1);
		const res = await scrape(metrics.requestHandler());
		expect(res).to.have.status(200);
		expect(res).to.have.header(
			'content-type',
			metrics.client.register.contentType,
		);
		expect(res.text).to.include('request_handler_gauge 1');
	});

	it('should respond with a 403 when the auth test fails', async () => {
		const res = await scrape(metrics.requestHandler(() => false));
		expect(res).to.have.status(403);
	});

	it('should respond with a 403 when an async auth test resolves to false', async () => {
		const res = await scrape(
			metrics.requestHandler(() => Promise.resolve(false)),
		);
		expect(res).to.have.status(403);
	});

	it('should serve the metrics when an async auth test resolves to true', async () => {
		const res = await scrape(
			metrics.requestHandler(() => Promise.resolve(true)),
		);
		expect(res).to.have.status(200);
	});

	it('should respond with a 403 when the auth test returns a non-boolean', async () => {
		// as a JavaScript caller could, e.g. returning the user it looked up
		const authTest = (() => ({ user: 'someone' })) as unknown as AuthTestFunc;
		const res = await scrape(metrics.requestHandler(authTest));
		expect(res).to.have.status(403);
	});

	it('should respond with a 500 and count an internal error when the auth test throws', async () => {
		const errsBefore = metrics.internalErrorCount;
		const res = await scrape(
			metrics.requestHandler(() => {
				throw new Error('auth failed');
			}),
		);
		expect(res).to.have.status(500);
		expect(metrics.internalErrorCount - errsBefore).to.equal(1);
	});

	it('should apply async auth tests to the aggregate request handler', async () => {
		const res = await scrape(
			metrics.aggregateRequestHandler(() => Promise.resolve(false)),
		);
		expect(res).to.have.status(403);
	});

	it('should respond with a 500 and count an internal error when collection fails', async () => {
		const name = 'request_handler_broken_gauge';
		new metrics.client.Gauge({
			name,
			help: 'a gauge which fails to collect',
			collect() {
				throw new Error('collection failed');
			},
		});
		try {
			const errsBefore = metrics.internalErrorCount;
			const res = await scrape(metrics.requestHandler());
			expect(res).to.have.status(500);
			expect(metrics.internalErrorCount - errsBefore).to.equal(1);
		} finally {
			metrics.client.register.removeSingleMetric(name);
		}
	});
});
