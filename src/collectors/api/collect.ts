import type { NextFunction, Request, Response } from 'express';
import onFinished from 'on-finished';

import type { MetricsGatherer } from '../../metrics-gatherer.ts';
import { describeAPIMetricsOnce } from './describe.ts';

export const collectAPIMetrics = (
	metrics: MetricsGatherer,
): ((req: Request, res: Response, next: NextFunction) => void) => {
	describeAPIMetricsOnce(metrics);

	// it may be necessary to modify the request object in various ways, this can
	// be done in this function. For example, a `_metrics_gatherer` object is
	// added to req and req.socket for the purposes of metrics observing functions
	const modifyReq = (req: Request) => {
		req._metrics_gatherer = {
			labels: {},
		};
		req.socket._metrics_gatherer ??= {};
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
		const startTime = performance.now();
		// A specific sequence of steps is used to keep track of the changing values
		// of req.socket.bytesRead and req.socket.bytesWritten
		//
		// These two quantities are observed when the request arrives and when it
		// has finished to subtract the difference, rather than simply observing
		// them when the request has finished, because the net.Socket objects (as
		// `.socket` on Request objects) are re-used by express, and so
		// socket.bytesRead will, at the very start of the request, give us the
		// bytesRead/bytesWritten by the last request to use the same net.Socket
		// object.
		const socketBytes = req.socket._metrics_gatherer!;
		const bytesReadPreviously = socketBytes.bytesRead ?? 0;
		const bytesWrittenPreviously = socketBytes.bytesWritten ?? 0;
		onFinished(res, () => {
			const duration = performance.now() - startTime;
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
			const { bytesRead, bytesWritten } = req.socket;
			socketBytes.bytesRead = bytesRead;
			socketBytes.bytesWritten = bytesWritten;
			metrics.histogram(
				'api_bytes_read',
				bytesRead - bytesReadPreviously,
				labels,
			);
			metrics.histogram(
				'api_bytes_written',
				bytesWritten - bytesWrittenPreviously,
				labels,
			);
			metrics.histogram('api_latency_milliseconds', duration, labels);
		});
		next();
	};
};
