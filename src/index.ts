/**
 * logpilot-node
 *
 * Zero-dependency SDK that captures unhandled exceptions and Express.js
 * errors and reports them to the LogPilot backend in a fire-and-forget,
 * fail-safe manner. Requires Node.js 18+ for the native `fetch` API and
 * `AbortSignal.timeout`.
 */

export interface LogPilotOptions {
  /** Full URL of the LogPilot ingestion endpoint. Falls back to LOGPILOT_API_URL. */
  apiUrl?: string;
  /** Logical name of the service reporting errors. Falls back to LOGPILOT_SERVICE_NAME. */
  serviceName?: string;
}

/** Payload shape strictly expected by the LogPilot FastAPI backend. */
interface ErrorPayload {
  service_name: string;
  error_type: string;
  stack_trace: string;
}

const DEFAULT_SERVICE_NAME = "unknown-service";
const REQUEST_TIMEOUT_MS = 2000;

interface ResolvedConfig {
  apiUrl?: string;
  serviceName: string;
}

let config: ResolvedConfig = {
  apiUrl: undefined,
  serviceName: DEFAULT_SERVICE_NAME,
};

/**
 * Initialize the SDK. Reads from environment variables as fallbacks:
 *  - LOGPILOT_API_URL
 *  - LOGPILOT_SERVICE_NAME
 */
export function init(options: LogPilotOptions = {}): void {
  config = {
    apiUrl: options.apiUrl ?? process.env.LOGPILOT_API_URL,
    serviceName:
      options.serviceName ??
      process.env.LOGPILOT_SERVICE_NAME ??
      DEFAULT_SERVICE_NAME,
  };
}

/**
 * Send an error to the LogPilot backend. This is intentionally fire-and-forget:
 * it never throws, never rejects, and silently swallows any network/timeout
 * failure so that error reporting can never break the host application.
 */
function sendError(error: Error): void {
  // If the SDK was never configured with a destination, do nothing.
  if (!config.apiUrl) {
    return;
  }

  const payload: ErrorPayload = {
    service_name: config.serviceName,
    error_type: error?.name || error?.constructor?.name || "Error",
    stack_trace: error?.stack || error?.message || "",
  };

  // Not awaited on purpose. We attach a catch handler so an unhandled
  // rejection can never bubble out of the SDK.
  void (async () => {
    try {
      await fetch(config.apiUrl as string, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      // Fail-safe: swallow all errors (network, timeout, abort, etc.).
    }
  })().catch(() => {
    /* Defensive: ensure nothing ever escapes. */
  });
}

/** Coerce an arbitrary thrown value into an Error instance. */
function toError(value: unknown): Error {
  if (value instanceof Error) {
    return value;
  }
  if (typeof value === "string") {
    return new Error(value);
  }
  try {
    return new Error(JSON.stringify(value));
  } catch {
    return new Error(String(value));
  }
}

/**
 * Attach global listeners for `uncaughtException` and `unhandledRejection`.
 * Errors are forwarded to LogPilot. This does not exit the process or
 * re-throw, leaving the host application's own handlers in control.
 */
export function catchGlobalErrors(): void {
  process.on("uncaughtException", (error: Error) => {
    sendError(toError(error));
  });

  process.on("unhandledRejection", (reason: unknown) => {
    sendError(toError(reason));
  });
}

/** Loosely-typed Express handler signature to avoid an `express` dependency. */
type ExpressErrorMiddleware = (
  err: any,
  req: any,
  res: any,
  next: (err?: any) => void
) => void;

/** Loosely-typed async (or sync) Express route handler. */
type ExpressRouteHandler = (
  req: any,
  res: any,
  next: (err?: any) => void
) => any;

/**
 * Express error-handling middleware. Reports the error to LogPilot and then
 * forwards it to the next handler so the host app's existing error flow is
 * preserved. Register it after your routes: `app.use(logpilot.expressErrorHandler())`.
 */
export function expressErrorHandler(): ExpressErrorMiddleware {
  return (err, _req, _res, next) => {
    sendError(toError(err));
    next(err);
  };
}

/**
 * Wrap an async (or sync) Express route handler so that any thrown error or
 * rejected promise is automatically forwarded to `next(err)`. This routes the
 * error into the normal Express error flow (and therefore into
 * `expressErrorHandler()`), removing the need for a `try/catch` in every route.
 *
 * @example
 *   app.get("/users/:id", logpilot.asyncHandler(async (req, res) => {
 *     const user = await db.getUser(req.params.id); // may throw/reject
 *     res.json(user);
 *   }));
 */
export function asyncHandler(handler: ExpressRouteHandler): ExpressRouteHandler {
  return (req, res, next) => {
    try {
      const result = handler(req, res, next);
      if (result && typeof (result as any).then === "function") {
        (result as Promise<unknown>).catch(next);
      }
    } catch (err) {
      next(err);
    }
  };
}

const logpilot = {
  init,
  catchGlobalErrors,
  expressErrorHandler,
  asyncHandler,
};

export default logpilot;
