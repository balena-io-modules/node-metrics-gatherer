import type { NextFunction, Request, Response } from 'express';
import onFinished from 'on-finished';

import type { MetricsGatherer } from '../../metrics-gatherer.ts';
import type { LabelSet } from '../../types.ts';
import { describeAPIMetricsOnce } from './describe.ts';

export const collectAPIMetrics = (
	metrics: MetricsGatherer,
): ((req: Request, res: Response, next: NextFunction) => void) => {
	describeAPIMetricsOnce(metrics);

	// it may be necessary to modify the request object in various ways, this can
	// be done in this function. For example, a `_metrics_gatherer` object is
	// added to req and req.connection for the purposes of metrics observing functions
	const modifyReq = (req: Request) => {
		req._metrics_gatherer = {
			labels: {},
		};
		req.connection._metrics_gatherer ??= {};
	};

	// A specific sequence of steps is used to keep track of the changing values of
	// req.connection.bytesRead and req.connection.bytesWritten
	//
	// These two quantities are observed when the request arrives and when it
	// has finished to subtract the difference, rather than simply observing them
	// when the request has finished, because the net.Socket objects (as
	// `.connection` on Request objects) are re-used by express, and so
	// connection.bytesRead will, at the very start of the request, give us the
	// bytesRead/bytesWritten by the last request to use the same net.Socket object.
	const observeBytesRW = (req: Request): ((labels: LabelSet) => void) => {
		const bytesReadPreviously =
			req.connection._metrics_gatherer!.bytesRead ?? 0;
		const bytesWrittenPreviously =
			req.connection._metrics_gatherer!.bytesWritten ?? 0;
		return (labels) => {
			const bytesReadDelta = req.connection.bytesRead - bytesReadPreviously;
			const bytesWrittenDelta =
				req.connection.bytesWritten - bytesWrittenPreviously;
			req.connection._metrics_gatherer!.bytesRead = req.connection.bytesRead;
			req.connection._metrics_gatherer!.bytesWritten =
				req.connection.bytesWritten;
			metrics.histogram('api_bytes_read', bytesReadDelta, labels);
			metrics.histogram('api_bytes_written', bytesWrittenDelta, labels);
		};
	};

	// observe the request latency using process.hrtime
	const observeLatency = (): ((labels: LabelSet) => void) => {
		const t0 = process.hrtime();
		return (labels) => {
			const dt = process.hrtime(t0);
			const duration = dt[0] * 1000 + dt[1] / 1e6;
			metrics.histogram('api_latency_milliseconds', duration, labels);
		};
	};

	// attach a middleware to all requests to observe various metrics
	//
	// The client library keeps a reference to the labels object it is given the
	// first time it sees a combination of label values, so only ever pass it
	// copies: `req._metrics_gatherer.labels` is modified as the request is
	// handled, which would otherwise change the labels of recorded series.
	return (req: Request, res: Response, next: NextFunction) => {
		modifyReq(req);
		metrics.counter('api_arrival_total', 1, {
			...req._metrics_gatherer.labels,
		});
		const onFinishFuncs = [observeBytesRW(req), observeLatency()];
		onFinished(res, () => {
			// check whether the response was fully sent, as `req.aborted` misses
			// clients which disconnect after sending their whole request, or while
			// still uploading its body
			req._metrics_gatherer.labels.state = res.writableFinished
				? 'completed'
				: 'aborted';
			// `res.statusCode` defaults to 200 even if no response was started
			req._metrics_gatherer.labels.statusCode =
				res.headersSent && res.statusCode ? String(res.statusCode) : '';
			const labels = { ...req._metrics_gatherer.labels };
			for (const f of onFinishFuncs) {
				f(labels);
			}
		});
		next();
	};
};
