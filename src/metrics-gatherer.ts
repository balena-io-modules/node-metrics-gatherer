import type express from 'express';
import prometheus from '@prometheus-io/client';

import { debug } from './config.ts';
import { collectAPIMetrics } from './collectors/api/collect.ts';

import type {
	AuthTestFunc,
	CustomParams,
	Kind,
	LabelSet,
	MetricInstances,
	MetricsMap,
	MetricsMetaMap,
} from './types.ts';

export class MetricsGathererError extends Error {}

const constructors: {
	[K in Kind]: new (
		config: prometheus.MetricConfiguration<string> & CustomParams,
	) => MetricInstances[K];
} = {
	gauge: prometheus.Gauge,
	counter: prometheus.Counter,
	summary: prometheus.Summary,
	histogram: prometheus.Histogram,
};

interface Describer {
	[kind: string]: (
		name: string,
		help: string,
		customParams?: CustomParams,
	) => void;
}

export class MetricsGatherer {
	public internalErrorCount: number;
	/**
	 * The descriptions of the metrics, by name.
	 *
	 * This is currently an object without a prototype, so that names such as
	 * `constructor` work. It will change to a `Map` in the next major version, so
	 * avoid relying on its type.
	 */
	public meta: MetricsMetaMap;
	private metrics: MetricsMap;
	private defaultMetricsCollected: boolean;
	public describe: Describer;
	public client = prometheus;

	constructor() {
		this.initState();
		this.setupDescribe();
	}

	private initState() {
		try {
			// no inherited properties, so that metric names such as `constructor` or
			// `toString` aren't mistaken for existing metrics or descriptions
			this.metrics = {
				gauge: new Map(),
				counter: new Map(),
				histogram: new Map(),
				summary: new Map(),
			};
			this.meta = Object.create(null);
			this.internalErrorCount = 0;
			// `clear()` unregisters the default metrics, so they can be collected again
			this.defaultMetricsCollected = false;
		} catch (e) {
			this.err(e);
		}
	}

	private setupDescribe() {
		this.describe = {};
		for (const kind of ['gauge', 'counter', 'histogram', 'summary'] as const) {
			this.describe[kind] = (
				name: string,
				help: string,
				customParams: CustomParams = {},
			) => {
				if (this.meta[name]) {
					throw new MetricsGathererError(
						`tried to describe metric "${name}" twice`,
					);
				} else {
					this.meta[name] = {
						kind,
						help,
						customParams,
					};
				}
			};
		}
	}

	// observe a gauge metric
	public gauge(name: string, val: number, labels: LabelSet = {}) {
		try {
			this.ensureExists('gauge', name, labels).set(labels, val);
		} catch (e) {
			this.err(e);
		}
	}

	// increment a counter or gauge
	public inc(name: string, val = 1, labels: LabelSet = {}) {
		try {
			// use the kind of the existing metric, or if there isn't one create
			// either a counter if `_total` suffix is found, or a gauge otherwise
			const kind =
				this.meta[name]?.kind ??
				(name.endsWith('_total') ? 'counter' : 'gauge');
			// check before `ensureExists`, so that a described metric of another
			// kind isn't created by a call which is then rejected
			if (kind !== 'gauge' && kind !== 'counter') {
				throw new MetricsGathererError(
					`Tried to increment non-gauge, non-counter metric ${name}`,
				);
			}
			this.ensureExists(kind, name, labels).inc(labels, val);
		} catch (e) {
			this.err(e);
		}
	}

	// decrement a gauge
	public dec(name: string, val = 1, labels: LabelSet = {}) {
		try {
			// use the existing metric, or if there isn't one create a gauge
			if ((this.meta[name]?.kind ?? 'gauge') !== 'gauge') {
				throw new MetricsGathererError(
					`Tried to decrement non-gauge metric ${name}`,
				);
			}
			this.ensureExists('gauge', name, labels).dec(labels, val);
		} catch (e) {
			this.err(e);
		}
	}

	// observe a counter metric
	public counter(name: string, val = 1, labels: LabelSet = {}) {
		try {
			this.ensureExists('counter', name, labels).inc(labels, val);
		} catch (e) {
			this.err(e);
		}
	}

	// observe a summary metric
	public summary(
		name: string,
		val: number,
		labels: LabelSet = {},
		customParams: CustomParams = {},
	) {
		try {
			this.ensureExists('summary', name, labels, customParams).observe(
				labels,
				val,
			);
		} catch (e) {
			this.err(e);
		}
	}

	// observe a histogram metric
	public histogram(
		name: string,
		val: number,
		labels: LabelSet = {},
		customParams: CustomParams = {},
	) {
		try {
			this.ensureExists('histogram', name, labels, customParams).observe(
				labels,
				val,
			);
		} catch (e) {
			this.err(e);
		}
	}

	// observe both a histogram and a summary, adding suffixes to differentiate
	public histogramSummary(name: string, val: number, labels: LabelSet = {}) {
		try {
			this.histogram(`${name}_hist`, val, labels);
			this.summary(`${name}_summary`, val, labels);
		} catch (e) {
			this.err(e);
		}
	}

	// check that a metric is of the given type(s)
	public checkMetricType(name: string, kinds: string[]): boolean {
		const kind = this.meta[name]?.kind;
		return kind != null && kinds.includes(kind);
	}

	public getMetric<T extends string = string>(
		name: string,
	): prometheus.Metric<T> | undefined {
		if (this.meta[name]) {
			return this.metrics[this.meta[name].kind].get(name);
		}
	}

	public exists(name: string): boolean {
		return this.getMetric(name) != null;
	}

	// used declaratively to ensure a given metric of a certain kind exists
	private ensureExists<K extends Kind>(
		kind: K,
		name: string,
		labels: LabelSet = {},
		customParams: CustomParams = {},
	) {
		// if exists, bail early
		const existing = this.metrics[kind].get(name);
		if (existing != null) {
			return existing;
		}
		// if no meta, describe by default to satisfy prometheus
		if (!this.meta[name]) {
			this.describe[kind](name, `undescribed ${kind} metric`, {
				labelNames: Object.keys(labels),
				...customParams,
			});
		} else if (this.meta[name].kind !== kind) {
			// if name already associated with another kind, throw error
			throw new MetricsGathererError(
				`tried to use ${name} twice - first as ` +
					`${this.meta[name].kind}, then as ${kind}`,
			);
		}
		// create prometheus.Metric instance
		const metric = new constructors[kind]({
			name,
			help: this.meta[name].help,
			labelNames: Object.keys(labels),
			...customParams,
			...this.meta[name].customParams,
		});
		this.metrics[kind].set(name, metric);
		return metric;
	}

	// reset the metrics or only a given metric if name supplied
	public reset(name?: string) {
		try {
			if (!name) {
				prometheus.register.resetMetrics();
			} else {
				const metric = this.getMetric(name);
				if (metric) {
					metric.reset();
				}
			}
		} catch (e) {
			this.err(e);
		}
	}

	// only an explicit `true` (or a promise of one) grants access, so that an
	// auth test which returns any other truthy value, or nothing, fails closed
	private async isAuthorized(
		req: express.Request,
		authTest?: AuthTestFunc,
	): Promise<boolean> {
		return authTest == null || (await authTest(req)) === true;
	}

	// create an express request handler given an auth test function
	public requestHandler(authTest?: AuthTestFunc): express.Handler {
		return async (req: express.Request, res: express.Response) => {
			try {
				if (!(await this.isAuthorized(req, authTest))) {
					return res.status(403).send();
				}
				// collect before sending the status, so that a failure can still be
				// reported as an error rather than leaving a 200 response unfinished
				const metrics = await prometheus.register.metrics();
				res.writeHead(200, {
					'Content-Type': prometheus.register.contentType,
				});
				res.end(metrics);
			} catch (err) {
				this.err(err);
				res.status(500).send();
			}
		};
	}

	/**
	 * Create an express request handler given an auth test function which is suitable
	 * for use in a context where we're using node's `cluster` module.
	 * Note: This *must* be paired with an `aggregateRequestWorker()` call on all workers
	 */
	public aggregateRequestHandler(authTest?: AuthTestFunc): express.Handler {
		const aggregatorRegistry = new prometheus.ClusterRegistry();
		return async (req, res) => {
			try {
				if (!(await this.isAuthorized(req, authTest))) {
					return res.status(403).send();
				}
				const metrics = await aggregatorRegistry.clusterMetrics();
				res.set('Content-Type', aggregatorRegistry.contentType);
				res.send(metrics);
			} catch (err) {
				this.err(err);
				res.status(500).send();
			}
		};
	}
	public aggregateRequestWorker(): void {
		// Ensure the worker listener is registered by instantiating the class
		// tslint:disable-next-line:no-unused-expression-chai
		new prometheus.ClusterRegistry();
	}

	// collect default metrics (underlying @prometheus-io/client), only
	// registering them once, as registering them again throws
	public collectDefaultMetrics() {
		if (this.defaultMetricsCollected) {
			return;
		}
		try {
			prometheus.collectDefaultMetrics();
			this.defaultMetricsCollected = true;
		} catch (e) {
			this.err(e);
		}
	}

	// collect generic API metrics given an express app
	public collectAPIMetrics(app: express.Application): express.Application {
		app.use(collectAPIMetrics(this));
		return app;
	}

	// get the prometheus output
	public async output(): Promise<string> {
		try {
			return await prometheus.register.metrics();
		} catch (e) {
			this.err(e);
			return '';
		}
	}

	// clear all metrics
	public clear() {
		try {
			prometheus.register.clear();
			this.initState();
		} catch (e) {
			this.err(e);
		}
	}

	private err(e: unknown) {
		debug(e);
		this.internalErrorCount++;
	}
}
