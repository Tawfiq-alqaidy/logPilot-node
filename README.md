# logpilot-node

The official **zero-dependency** Node.js SDK for [LogPilot AI](https://logpilot.ai). It captures unhandled exceptions and Express.js errors and ships them to your LogPilot backend **asynchronously**, in a fire-and-forget, fail-safe manner so it never blocks the event loop or breaks your app.

- Zero runtime dependencies
- Native `fetch` with a short timeout (Node.js **18+**)
- Global error capture (`uncaughtException`, `unhandledRejection`)
- Drop-in Express error middleware
- `asyncHandler` wrapper to auto-forward async route errors
- Silently ignores network failures (your app keeps running no matter what)

## Installation

```bash
npm i logpilot-node
```

> Requires Node.js 18 or newer (uses the built-in `fetch` API and `AbortSignal.timeout`).

## Quick start

Initialize the SDK **as early as possible** at the top of your application entry file (`index.ts` / `index.js`), before any other code runs.

```ts
import logpilot from "logpilot-node";

logpilot.init({
  apiUrl: "https://api.logpilot.ai/ingest",
  serviceName: "my-service",
});

// Capture unhandled exceptions and promise rejections globally.
logpilot.catchGlobalErrors();
```

### Environment variable fallbacks

If you omit `apiUrl` or `serviceName`, the SDK reads them from the environment:

| Option        | Environment variable      |
| ------------- | ------------------------- |
| `apiUrl`      | `LOGPILOT_API_URL`        |
| `serviceName` | `LOGPILOT_SERVICE_NAME`   |

```ts
import logpilot from "logpilot-node";

// Reads LOGPILOT_API_URL and LOGPILOT_SERVICE_NAME from process.env
logpilot.init();
logpilot.catchGlobalErrors();
```

> If no `apiUrl` is configured (neither via options nor env var), the SDK becomes a no-op and never sends any requests.

## Express usage

Register the error handler **after** your routes so it can catch errors thrown by them. It reports the error to LogPilot and then calls `next(err)`, leaving your existing error-handling flow untouched.

```ts
import express from "express";
import logpilot from "logpilot-node";

logpilot.init({
  apiUrl: process.env.LOGPILOT_API_URL,
  serviceName: "my-express-app",
});

const app = express();

// ... your routes ...
app.get("/", (_req, _res) => {
  throw new Error("Something broke!");
});

// Report errors to LogPilot, then pass them along.
app.use(logpilot.expressErrorHandler());

// Your own error handler still runs as usual.
app.use((err, _req, res, _next) => {
  res.status(500).json({ error: "Internal Server Error" });
});

app.listen(3000);
```

### Async routes with `asyncHandler`

In Express 4, errors thrown inside an `async` route handler are **not** automatically passed to error middleware, so without help they would never reach `expressErrorHandler()`. Wrap your async handlers with `asyncHandler` to forward any thrown error or rejected promise to `next(err)` automatically, no `try/catch` required.

```ts
import logpilot from "logpilot-node";

// Before: manual try/catch in every route
app.get("/users/:id", async (req, res, next) => {
  try {
    const user = await db.getUser(req.params.id);
    res.json(user);
  } catch (err) {
    next(err);
  }
});

// After: wrap it once and forget about try/catch
app.get(
  "/users/:id",
  logpilot.asyncHandler(async (req, res) => {
    const user = await db.getUser(req.params.id); // may throw/reject
    res.json(user);
  })
);
```

Errors caught by `asyncHandler` flow into Express's normal error pipeline and therefore into `logpilot.expressErrorHandler()`, so they get reported just like any other error.

## API

### `init(options?)`

```ts
init(options?: { apiUrl?: string; serviceName?: string }): void
```

Configures the SDK. Falls back to `LOGPILOT_API_URL` and `LOGPILOT_SERVICE_NAME` environment variables.

### `catchGlobalErrors()`

Attaches listeners to `process.on("uncaughtException")` and `process.on("unhandledRejection")`. Errors are forwarded to LogPilot. This does **not** exit the process or re-throw, so your own handlers remain in control.

### `expressErrorHandler()`

Returns an Express error-handling middleware `(err, req, res, next)` that reports the error and then calls `next(err)`.

### `asyncHandler(handler)`

```ts
asyncHandler(handler: (req, res, next) => any): (req, res, next) => void
```

Wraps an async (or sync) Express route handler and forwards any thrown error or rejected promise to `next(err)`, routing it into the standard Express error flow (and thus into `expressErrorHandler()`).

## Payload

Each captured error is sent as a `POST` request with the following JSON body:

```json
{
  "service_name": "my-service",
  "error_type": "TypeError",
  "stack_trace": "TypeError: ... \n    at ..."
}
```

## License

MIT
