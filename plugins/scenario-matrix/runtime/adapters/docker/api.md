## docker adapter

1. How is it stood up for real?

   The services under test run as containers, started by the project's own compose file or by its `lifecycle.up` command. The adapter adds nothing to start. It talks to the `docker` CLI on the host, so the CLI must be on `PATH` and its daemon reachable. When either is missing, every lever fails as Blocked, never as a product failure.

2. How do you know it is ready, without waiting a fixed time?

   For a container that was stopped, `StopContainer` polls after `docker start` until the container answers. `fault_containers.<container>.ready_via` names the container that probes readiness of the faulted one. Docker itself does not read it: a database adapter registers the probe that does (through `addReadyProbe`), and that probe decides first for the containers it understands. For every other container docker alone judges: a container with a healthcheck is ready when docker reports it `healthy`, and one without is ready when docker reports it `running`. The wait ends at the first ready answer or after 60 seconds, and a container that never answers is Blocked.

3. What deterministic marker shows it processed something?

   A line in the container's log. `LogLines.of(service, { grep })` answers the lines `docker logs` holds since the current attempt began, and `NoLogLine.in(service, pattern)` asserts that none matches. Print a unique token from the code path under test and grep for it, rather than counting lines.

4. How do you force it to fail and undo that?

   `PauseDatabase.container(name)`, an interaction a database adapter provides, pauses the container through this adapter's `dbFault` driver, and `StopContainer.named(container, opts)` stops it. `PauseDatabase` registers its restore on the actor's database ability and `StopContainer` registers its restore on the actor's `ManageContainers`, and each ability undoes it, in reverse order, when the attempt ends, however it ended. A pause leaves the socket bound, so a client connects and then hangs. A stop removes the container from docker's DNS, so the client fails at once. Both are opt-in: the environment variable `SCN_ALLOW_CONTAINER_FAULT=1` must be set, the container must be named in `infra.env_registry` (`fault_containers`, or a container another adapter's registry names), and it must not be listed in `adapters.docker.sharedContainers`. A recovery is armed on process exit, SIGTERM and SIGINT, so a scenario that dies mid-fault does not leave the container paused or stopped.

5. What does it do that the others don't?

   It owns the docker process boundary. `dockerRun(args, stdin, opts)` is the one place the CLI is spawned, and it sorts failures: the daemon's own refusals (a stopped, removed or paused container, an unreachable daemon, a permission error on the socket) are Blocked, and every other non-zero exit stays an untyped error that reaches KO. `dockerRun(args, stdin, { timeoutMs })` kills a command still running at the limit and rejects untyped, because a hang says nothing about the environment. Another adapter that drives a client inside a container registers its own environment-failure text with `addEnvironmentFailure(re)`. `dockerExecPooled(args, stdin, opts)` takes the same arguments for an `exec -i <container> <argv...>` call and runs it through a long-lived `docker exec -i <container> sh`, so each call starts one process inside the container instead of a whole docker exec. Each call still starts its own process from the same argv, so nothing one call leaves behind reaches the next, and its failure is sorted as `dockerRun` sorts it. A call of any other shape, a call with `timeoutMs`, and every call to a container without a working `sh` go to `dockerRun` unchanged. A shell spawned before its container was paused hangs on its next call, so `dbFault` and `stopFault` call `closePooledShells(container)` before they pause or stop a container. A pause made outside the harness is not seen. It also supplies the `logSource.docker` driver, so any other adapter's container can be read as a log source.

### Registry keys

```yaml
infra:
  env_registry:
    log_sources:            # service name -> the container whose log it is
      web: { container: app-web }
    fault_containers:       # containers a fault may touch; ready_via names the probing container, optional
      app-queue: {}
      app-cache: { ready_via: app-probe }
```

`log_sources` entries become sources of kind `docker`. Both keys are validated when the registry loads.

### Levers

| Lever | Signature | Notes |
| --- | --- | --- |
| `LogLines` | `LogLines.of(service, { grep })` | A question. Lines since the attempt began, merged from stdout and stderr, ANSI colour removed, sorted by timestamp. |
| `NoLogLine` | `NoLogLine.in(service, pattern)` | An interaction. Ko when a line matches. |
| `dbFault` | driver `dbFault(reg, container, opts)` | Pauses. `restore()` unpauses. Reached through `PauseDatabase.container`, not exported to scripts. |
| `ManageContainers` | built by the Stage | The ability to stop containers. The Stage builds one per scope in each attempt and gives it to every actor with that scope, so a script never builds it. An actor without it throws an `Inconclusive` that names the docker adapter. It keeps a private context whose cleanups its `discard()` runs in reverse order, each in its own try. |
| `StopContainer` | `StopContainer.named(container, opts)` | An interaction. Stops the container. When the ability is discarded the container is started again and waited for until it answers, and a container that never answers is Blocked. No other container command ships. |
| `stopFault` | `stopFault(ctx, reg, container, opts)` | The lever behind `StopContainer`. It is not exported to scripts. |

A log read with no slice start (the lever was called outside `scenario()`) is Inconclusive, never a whole-history read.

### Configuration

```json
{ "adapters": { "docker": { "sharedContainers": ["app-web"], "selftest": { "logSource": "web" } } } }
```

- `sharedContainers`: containers every service runs in. Both faults refuse them, because pausing one freezes every service and the row can no longer attribute what it sees. Default: none.
- `selftest.logSource`: a service name from `log_sources`. When set, `selftest.mjs` reads it as a probe. When null, that probe is skipped.

### Other contributions

- Lint: `docker-exec` rejects `spawn('docker', ...)` and `docker exec` in compiled scripts. Use a lever.
- Selftest: `docker logs: reads the configured source as lines`, and two `dbFault` refusal probes that never reach docker.
- Verify: `docker exec {container} test -e {path}` checks that an artifact exists inside a container.
