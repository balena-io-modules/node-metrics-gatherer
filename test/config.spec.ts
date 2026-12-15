import { expect } from 'chai';
import 'mocha';

import { bytesRWBuckets, latencyBuckets, parseBuckets } from '../src/config.ts';

// @prometheus-io/client exports buckets in the order given, so a repeated or
// out-of-order boundary produces inconsistent cumulative counts
const expectStrictlyIncreasing = (buckets: number[]) => {
	for (let i = 1; i < buckets.length; i++) {
		expect(buckets[i]).to.be.greaterThan(buckets[i - 1]);
	}
};

describe('Config', () => {
	describe('latencyBuckets', () => {
		it('should cover 4ms to ~65s in milliseconds', () => {
			expect(latencyBuckets[0]).to.equal(4);
			expect(latencyBuckets.at(-1)).to.equal(65536);
		});

		it('should be strictly increasing', () => {
			expectStrictlyIncreasing(latencyBuckets);
		});
	});

	describe('bytesRWBuckets', () => {
		it('should cover 256 bytes to 4GB', () => {
			expect(bytesRWBuckets[0]).to.equal(256);
			expect(bytesRWBuckets.at(-1)).to.equal(4 * 1024 ** 3);
		});

		it('should be strictly increasing', () => {
			expectStrictlyIncreasing(bytesRWBuckets);
		});
	});

	describe('parseBuckets', () => {
		it('should keep fractional boundaries', () => {
			expect(parseBuckets('0.5,2.5,10')).to.eql([0.5, 2.5, 10]);
		});

		it('should sort and de-duplicate boundaries', () => {
			expect(parseBuckets('10,4,4,1')).to.eql([1, 4, 10]);
		});

		it('should ignore whitespace, empty and non-numeric entries', () => {
			expect(parseBuckets(' 10, 5,,abc')).to.eql([5, 10]);
		});

		it('should fall back to the default when there are no valid boundaries', () => {
			expect(parseBuckets(undefined)).to.equal(undefined);
			expect(parseBuckets('')).to.equal(undefined);
			expect(parseBuckets('abc')).to.equal(undefined);
		});
	});
});
