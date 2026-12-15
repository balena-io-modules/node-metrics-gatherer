import { expect } from 'chai';
import 'mocha';

import { metrics } from '../src/index.ts';

describe('Metric kind checks', () => {
	beforeEach(() => {
		metrics.clear();
	});

	it('should not create a described histogram when inc() is rejected', async () => {
		metrics.describe.histogram('kind_check_histogram', 'a histogram');
		metrics.inc('kind_check_histogram');
		expect(metrics.internalErrorCount).to.equal(1);
		expect(metrics.exists('kind_check_histogram')).to.be.false;
		expect(await metrics.output()).not.to.include('kind_check_histogram');
	});

	it('should not create a described summary when dec() is rejected', async () => {
		metrics.describe.summary('kind_check_summary', 'a summary');
		metrics.dec('kind_check_summary');
		expect(metrics.internalErrorCount).to.equal(1);
		expect(metrics.exists('kind_check_summary')).to.be.false;
		expect(await metrics.output()).not.to.include('kind_check_summary');
	});

	it('should inc a described counter without the `_total` suffix', async () => {
		metrics.describe.counter('kind_check_counter', 'a counter');
		metrics.inc('kind_check_counter', 2);
		expect(metrics.internalErrorCount).to.equal(0);
		expect(await metrics.output()).to.include(
			'# TYPE kind_check_counter counter',
		);
	});

	it('should report that an unknown metric is of no kind without an error', () => {
		expect(metrics.checkMetricType('kind_check_unknown', ['gauge'])).to.be
			.false;
		expect(metrics.internalErrorCount).to.equal(0);
	});

	it('should report the kind of a described metric', () => {
		metrics.describe.gauge('kind_check_gauge', 'a gauge');
		expect(metrics.checkMetricType('kind_check_gauge', ['gauge'])).to.be.true;
		expect(metrics.checkMetricType('kind_check_gauge', ['counter'])).to.be
			.false;
	});
});
