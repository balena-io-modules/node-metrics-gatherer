import chai, { expect } from 'chai';
import chaiHttp from 'chai-http';
import 'mocha';

import express from 'express';

import { metrics } from '../src/index.ts';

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
