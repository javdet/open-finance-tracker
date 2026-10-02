# Errors, logging and metrics

## Errors

Each package owns its sentinels — `repository.ErrNotFound`, `repository.ErrAlreadyExists`,
`skills.ErrInvalidName`, `skills.ErrSystemSkill`, `systemprompts.ErrNotEditable`,
`service.ErrInvalidStatsRange`. Compare with `errors.Is`, never by string.

Wrap on the way up with context: `fmt.Errorf("load skill %s: %w", name, err)`. The wrap adds the
operation and its subject; it does not restate the inner error.

`handleServiceError` in `backend/internal/handler/respond.go` is the single switch that maps
sentinels to status codes. **Adding a sentinel without adding a case there turns a 404 or a 400
into a 500.** Pass `err.Error()` through when the message names the offending parameter and what
to do about it; use a flat string when it would leak internals.

Handlers respond through `writeJSON` / `writeError` (`{"error": "..."}`), not
`http.Error` or a bare `w.Write`.

## Logging

`log/slog` with key/value pairs, never formatted strings:

```go
slog.Error("failed to encode response", "error", err)
slog.Warn("system prompt override unreadable, using the built-in prompt", "path", p, "error", err)
```

The message is a lower-case phrase describing what happened; the subject goes in a key. Log at the
level that matches the consequence: `Warn` when there is a fallback, `Error` when the request or
the goroutine is lost.

## Metrics

`internal/metrics` is a leaf package — it imports no other `internal/*` except `version`. It owns
a private `prometheus.Registry` and a package default in an `atomic.Pointer`, so every recorder is
a no-op until `metrics.Setup` runs in `main.go`. New metrics go through this package's own API,
never by touching a registry from a call site.

Metrics are served by a **second `http.Server`** on `METRICS_PORT` (9090) — never a route on the
API router, which is the only thing routed publicly. Full list in `docs/metrics.md`.

Two things are load-bearing in the HTTP middleware, both fail silently, and both are guarded by
`middleware_metrics_test.go`: anything that hides `Flush()` breaks SSE, and anything that hides
`Unwrap()` breaks `writeDeadline`'s 30-minute budget. If you wrap `http.ResponseWriter`, forward
both.

There is **no OpenTelemetry** here — no code, no collector, no intention. Do not add spans, a
tracer or an OTel exporter.
