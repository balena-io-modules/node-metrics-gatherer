import type express from 'express';
import type prometheus from '@prometheus-io/client';

import type { Aggregator } from '@prometheus-io/client';

export interface LabelSet {
	[name: string]: string;
}

export interface CustomParams {
	percentiles?: number[];
	buckets?: number[];
	labelNames?: string[];
	aggregator?: Aggregator;
}

export interface MetricInstances<T extends string = string> {
	gauge: prometheus.Gauge<T>;
	counter: prometheus.Counter<T>;
	histogram: prometheus.Histogram<T>;
	summary: prometheus.Summary<T>;
}

export type Kind = keyof MetricInstances;

// `Map`s rather than plain objects, so that metric names such as `constructor`
// or `__proto__` can't collide with `Object.prototype` properties
export type MetricsMap<T extends string = string> = {
	[K in Kind]: Map<string, MetricInstances<T>[K]>;
};

export interface MetricsMeta {
	kind: Kind;
	help: string;
	customParams: CustomParams;
}

export interface MetricsMetaMap {
	[name: string]: MetricsMeta;
}

export type AuthTestFunc = (req: express.Request) => boolean | Promise<boolean>;
