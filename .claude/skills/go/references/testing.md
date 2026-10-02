# Testing the nib backend

141 `*_test.go` files live beside the code they cover, in the same package, so unexported helpers
are testable directly.

## Running them

Go is not on the host. Default to a throwaway container over this tree:

```bash
docker run --rm -v "$PWD/backend":/app -w /app golang:1.26 go test ./...
docker run --rm -v "$PWD/backend":/app -w /app golang:1.26 go test ./internal/service/... -run TestChatServiceSend -v
```

Never pass `--network host`: the container would reach a live backend on `:8080` and the mounted
`data/`, which is real application state.

When this repo's dev stack is up (`make dev-up`), `docker exec nib-dev-backend go test ./...` is
the fast path — it already has `./backend` mounted at `/app`.

**Sibling-checkout trap:** `../amotool` and `../toolchain` are older copies of this project and
their compose stacks use `amotool-*` container names. `docker exec amotool-backend …` tests their
source, not this one.

CI (`.github/workflows/build.yml`) runs `go vet ./...`, then `go test -race ./...`, then
`go build ./...`. Run the race detector locally before claiming a concurrency fix works.

## Style

Standard library only — no testify, gomock or mockery, and do not introduce one.

- `t.Parallel()` at the top of every test that has no shared global state.
- `t.TempDir()` for anything touching the filesystem; never write into `data/`.
- Table-driven subtests for input/output matrices; a plain sequence of `t.Fatalf` checks is fine
  for a single behaviour.
- Failure messages name the value and both sides: `t.Fatalf("Name = %q, want %q", def.Name, want)`.
  `t.Fatalf` when the test cannot continue, `t.Errorf` when it can.

## Doubles

Hand-written structs in the `_test.go` file, named `stub*` when they return canned data and
`fake*` when they carry behaviour — `stubVariableRepo`, `stubEmbedder`, `fakeStatsReader`,
`fakeSystemToolLister`. They satisfy the small consumer-side interface the code under test
declares, so a double implements two or three methods, not a whole repository.

`metrics.Setup` is never called from tests: every recorder is a no-op until it runs, which is
exactly what keeps service tests free of a Prometheus registry. Do not add a `Setup` call to make
a metric assertable — assert on the behaviour instead.
