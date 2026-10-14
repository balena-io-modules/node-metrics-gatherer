// TODO
import chai from 'chai';
import { expect } from 'chai';
import chaiHttp from 'chai-http';
import 'mocha';

import express from 'express';

import { metrics } from '../src/index.ts';

chai.use(chaiHttp);

describe('API metrics', () => {
	const app = metrics.collectAPIMetrics(express());
	app
		.use(express.json())
		.post('/echo', (req: express.Request, res: express.Response) => {
			res.send(req.body);
		});

	// listens on an ephemeral port, kept open across the tests
	const requester = chai.request(app).keepOpen();

	beforeEach(() => {
		metrics.reset();
	});

	after(() => {
		metrics.clear();
		requester.close();
	});

	it('should report all metrics after 1 request', async () => {
		const res = await requester
			.post('/echo')
			.type('json')
			.send({ hello: 'world' });
		expect(res).to.have.status(200);
		const output = await metrics.output();
		const metricsRegexps = [
			/^api_arrival_total 1$/m,
			/api_bytes_read_bucket{le="\+Inf",state="completed",statusCode="200"} 1/,
			/api_bytes_written_bucket{le="\+Inf",state="completed",statusCode="200"} 1/,
			/api_latency_milliseconds_count{state="completed",statusCode="200"} 1/,
		];
		for (const re of metricsRegexps) {
			expect(re.test(output)).to.be.true;
		}
	});

	it('should not label all arrivals with the outcome of the first request', async () => {
		const notFound = await requester.get('/not-found');
		expect(notFound).to.have.status(404);
		for (let i = 0; i < 2; i++) {
			const res = await requester
				.post('/echo')
				.type('json')
				.send({ hello: 'world' });
			expect(res).to.have.status(200);
		}
		const output = await metrics.output();
		expect(output).to.match(/^api_arrival_total 3$/m);
		expect(output).to.match(
			/^api_latency_milliseconds_count{state="completed",statusCode="404"} 1$/m,
		);
		expect(output).to.match(
			/^api_latency_milliseconds_count{state="completed",statusCode="200"} 2$/m,
		);
	});
});
