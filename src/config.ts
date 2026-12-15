import { exponentialBuckets } from '@prometheus-io/client';

import Debug from 'debug';
export const debug = Debug('node-metrics-gatherer');

// @prometheus-io/client uses bucket boundaries in the order given, and counts
// a repeated boundary again on export, so always sort and de-duplicate them
const normaliseBuckets = (buckets: number[]): number[] =>
	[...new Set(buckets)].sort((a, b) => a - b);

// parse comma-separated bucket boundaries, ignoring any which aren't numbers,
// and return undefined if none are valid so that the default is used instead
export const parseBuckets = (
	value: string | undefined,
): number[] | undefined => {
	if (value == null) {
		return;
	}
	const entries = value.split(',').map((s) => s.trim());
	const buckets = entries
		.filter((s) => s !== '')
		.map(Number)
		.filter(Number.isFinite);
	if (buckets.length !== entries.length) {
		debug(`ignoring invalid histogram bucket boundaries in "${value}"`);
	}
	if (buckets.length === 0) {
		return;
	}
	return normaliseBuckets(buckets);
};

// from 4 ms up to ~65 seconds, sqrt2 factor
// allows specification via env-var as comma-separated values
export const latencyBuckets =
	parseBuckets(process.env['NODE_METRICS_GATHERER_LATENCY_BUCKETS']) ??
	normaliseBuckets(exponentialBuckets(4, Math.SQRT2, 29).map(Math.round));

// from 256 bytes up to 4GB, sqrt2 factor
// allows specification via env-var as comma-separated values
export const bytesRWBuckets =
	parseBuckets(process.env['NODE_METRICS_GATHERER_BYTES_RW_BUCKETS']) ??
	normaliseBuckets(exponentialBuckets(256, Math.SQRT2, 49).map(Math.round));
