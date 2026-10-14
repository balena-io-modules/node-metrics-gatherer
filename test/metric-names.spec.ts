import { expect } from 'chai';
import 'mocha';

import { metrics } from '../src/index.ts';

describe('Metric names', () => {
	beforeEach(() => {
		metrics.clear();
	});

	// valid metric names which are also properties of `Object.prototype`
	for (const name of [
		'constructor',
		'toString',
		'valueOf',
		'hasOwnProperty',
		'__proto__',
	]) {
		it(`should support a metric named "${name}"`, async () => {
			expect(metrics.exists(name)).to.be.false;
			metrics.describe.gauge(name, `a gauge named ${name}`);
			metrics.gauge(name, 1);
			expect(metrics.internalErrorCount).to.equal(0);
			expect(metrics.exists(name)).to.be.true;
			expect(await metrics.output()).to.match(new RegExp(`^${name} 1$`, 'm'));
		});
	}
});
