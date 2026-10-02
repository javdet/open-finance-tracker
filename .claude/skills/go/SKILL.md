---
name: go
description: Code-level Go conventions for the nib backend — layering, sentinel errors, logging and test style. Load BEFORE writing, reviewing or refactoring Go under backend/ or agent-runner/ in this repository. Not needed merely to read Go, and not for Go in other repositories.
user-invocable: false
---

# Go conventions (nib backend)

Go 1.26, module `github.com/javdet/nib`, standard library first. Repo layout, the agent loop and
the toolchain are already in CLAUDE.md — this file only covers how an individual file gets written.

## Non-negotiables

1. **Go is not installed on the host.** Build, vet and test in a throwaway container, never with
   `--network host` (it would reach the live backend on `:8080` and the mounted `data/`):
   `docker run --rm -v "$PWD/backend":/app -w /app golang:1.26 go test ./...`
2. **Tests use the standard library only.** No testify, no gomock, no mockery. Assert with
   `if got != want { t.Fatalf("X = %q, want %q", got, want) }` and hand-write `stub*`/`fake*`
   structs. See `references/testing.md`.
3. **Observability is `prometheus/client_golang` + `log/slog`.** There is no OpenTelemetry in this
   repo and none is wanted. See `references/errors-and-logging.md`.
4. **Layering is handler → service → repository**, wired in `cmd/nib/main.go` through the named
   `handler.Deps` struct. A handler never takes a repository or a store; joining two collaborators
   is a service's job. Details in CLAUDE.md § Backend layering.
5. **A new sentinel error needs a case in `handleServiceError`**
   (`backend/internal/handler/respond.go`) or it silently degrades to a 500.
6. **Interfaces are declared by the consumer**, hold only the methods that consumer calls, and stay
   unexported unless another package implements them (`catalogSearcher`, `systemToolLister`).
7. **Comments explain why, not what.** Match the existing density: one short note on a non-obvious
   decision (caching, redaction, a deliberate omission), nothing else.

## References

Load on demand — do not read these up front.

| Read before | File |
|---|---|
| writing or changing a `*_test.go` | `references/testing.md` |
| adding an error path, a log line or a metric | `references/errors-and-logging.md` |
