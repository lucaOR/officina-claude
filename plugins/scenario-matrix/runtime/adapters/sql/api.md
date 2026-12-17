## sql adapter

This adapter is internal: detection never proposes it, and it arrives through the `requires` of a dialect adapter. It holds everything about SQL that does not depend on a client, and a dialect adapter supplies the client.

1. How is it stood up for real?

   The databases run inside containers that the project's own compose file or `lifecycle.up` command starts. The adapter starts nothing. It reaches a database with `docker exec -i <container> <client...> <database>` and pipes the SQL over stdin, so the `docker` CLI must be on `PATH` and the container running. The call goes through the docker adapter's `dockerExecPooled`, which reuses one shell per container. Each statement still starts its own client process. As a result, no session state (an open transaction, a session variable, a temporary table) carries from one statement to the next. A container that is stopped, removed or unreachable fails as Blocked, never as a product failure.

2. How do you know it is ready, without waiting a fixed time?

   The adapter does not wait. Its levers run one statement and either answer or fail. Whether a database container is answering after a fault is the dialect adapter's question: it registers the probe that `StopContainer` polls, through the docker adapter's `addReadyProbe`.

3. What deterministic marker shows it processed something?

   A row. `Rows.from(db, text)` answers the rows a statement produced. To use it, write the state the code under test should have left (an inserted row, a changed column) and read it back with `OneRow` or `Value`. Select the specific row by a unique key instead of counting.

4. How do you force it to fail and undo that?

   `PauseDatabase.container(name)` pauses a database's container, through the docker adapter's lever, and `FreezeSchema.named(schema)` locks one schema, through the dialect adapter's `schemaFreeze` driver. Each registers its undo on the actor's `QueryADatabase`, which runs them in reverse order when the attempt ends, however it ended. A refusal is the other thing this adapter forces: a target outside the scenario databases is rejected before anything runs.

5. What does it do that the others don't?

   It owns the guard that keeps a scenario inside its own databases, and it picks the client by dialect. `assertScnTarget` refuses any database whose name does not start with the configured `dbPrefix` (default `scn_`), before the registry is even consulted. A `db` entry names its dialect either by stating `dialect` or by its client. The adapter asks every installed `sql.<dialect>` driver whether its `clients` pattern matches the client's first word, and a client nobody claims is Blocked with the two remedies.

### Registry keys

```yaml
infra:
  env_registry:
    db:                       # database name -> where its client runs
      scn_app: "app_db <client> -uroot"            # "<container> <client...>", dialect inferred from the client
      scn_admin: { container: admin_db, client: "<client> -uroot", dialect: <dialect> }   # dialect stated
```

A mapping entry takes `client` as a string or a list of arguments. The key `db` is validated when the registry loads, and `reg.dbTarget(name)` returns `{ db, container, client, dialect }`. The containers of the `db` entries count as part of the fault perimeter that `StopContainer` checks.

### Matrix ops

A row's `db` op names a scenario database in `target` and holds its statement, inline, in `sql`. It appears in `setup`, and under `mutate` in `steps`:

```yaml
setup:
  - db: { target: scn_app, sql: "INSERT INTO account (email) VALUES ('a@example.test')" }
steps:
  - mutate: { db: { target: scn_app, sql: "UPDATE account SET disabled = 1 WHERE email = 'a@example.test'" } }
```

`target` must start with `dbPrefix`, and the matrix self-check refuses any other. The adapter also owns the `seed` artifact kind. A seed artifact must name a `target` that starts with `dbPrefix`, and a matrix with any db target needs a top-level `infra` block with `provisioning`, `teardown` and `baseline_restore`. A dialect adapter's setup rehearsal, when it has one, runs these statements against the real schema.

### The ability

`QueryADatabase` is the ability to query and perturb the scenario databases. The Stage builds one per scope in each attempt and gives it to every actor with that scope, so a script never builds it. An actor without it throws an `Inconclusive` that names the sql adapter. It keeps a private context whose cleanups its `discard()` runs in reverse order, each in its own try.

| Name | Kind | Signature | Notes |
| --- | --- | --- | --- |
| `Rows` | question | `Rows.from(db, text, opts)` | The rows the text produced, as objects. NULL is `null`. |
| `OneRow` | question | `OneRow.from(db, text, opts)` | The first row, `null` for none, Ko for more than one. |
| `Value` | question | `Value.from(db, text, opts)` | The first column of the row, or `null`. |
| `Execute` | interaction | `Execute.statement(db, text, opts)` | Runs the text and discards the rows. |
| `PauseDatabase` | interaction | `PauseDatabase.container(name, opts)` | Pauses the container. Undone on discard. Needs the docker adapter's opt-in. |
| `FreezeSchema` | interaction | `FreezeSchema.named(schema, opts)` | Locks every table of the schema. Undone on discard. Blocked when no dialect adapter drives it. |

`opts` goes to the lever behind the name, which is how a test injects a runner. A script reaches a database only through these.

### Raw levers

| Lever | Signature | Notes |
| --- | --- | --- |
| `sql` | `sql(reg, db, text, opts)` | Runs the text and returns the rows as objects. NULL is `null`. |
| `one` | `one(reg, db, text, opts)` | The first row, `null` for none, Ko for more than one. |
| `scalar` | `scalar(reg, db, text, opts)` | The first column of `one`. |

A compiled script cannot call a raw lever, because the lint rule refuses it. They are the implementation behind the ability, for a task in the project's `_lib`.

The target guard runs inside `sql`, before the registry is consulted. `one` calls `sql` and `scalar` calls `one`, so the guard reaches all three and every name above, and its refusal is Blocked. The guard checks the target argument and not the statement, so a statement that names another database still reaches it. The `ambient-db` lint rule covers that case.

### The dialect driver

A dialect adapter provides `drivers['sql.<dialect>']` as `{ clients: RegExp, args(target, text): string[], parse(raw): rows }`. `args` returns the docker arguments and the SQL goes to stdin. `parseRows(raw)` from `db.mjs` reads a header line followed by tab-separated rows with the client's backslash escapes (`\t`, `\n`, `\\`); `parseRows(raw, { escaped: false })` reads them verbatim, for a client that escapes nothing.

### Configuration

```json
{ "adapters": { "sql": { "dbPrefix": "scn_", "ambientDbPrefixes": ["local", "shared"] } } }
```

- `dbPrefix`: the prefix every database a scenario reaches must start with. Default: `scn_`. A blank or non-string value is Blocked when the prefix is read, because an empty prefix matches every name and would turn off every guard. Every adapter that checks a database name reads this same value, so the one setting holds for all of them. A top-level `dbPrefix` left over from 0.2.x is refused at config load, with this key named as its new home.
- `ambientDbPrefixes`: the words that begin an ambient database name. Default: `["local"]`. An empty list turns the `ambient-db` rule off.

### Other contributions

- Lint: `ambient-db` rejects a name such as `local_app` anywhere in a compiled script, comments included, because the target guard cannot see a name inside the SQL. It is case-sensitive, so a constant such as `LOCAL_ONLY` is not a database. `prefix-literal` flags a `scn_` string literal that is not the first argument of `Rows.from`, `OneRow.from`, `Value.from`, `Execute.statement` or `FreezeSchema.named`.
