# Architecture

ThreatLens is a modular monolith with an optional worker tier. Engines are separate packages with no HTTP or database-write code, so any of them could become a service later without a rewrite.

## Request path

1. The React client calls a typed API module. A central client attaches the access token and refreshes it once when it expires, however many requests hit the expiry together.
2. FastAPI authenticates the user, applies the rate limit and checks the role.
3. The route loads an `IntelContext` for the caller's organisation.
4. An engine computes a result from that context and returns plain data.

## The context object

`repositories/context.py` loads one organisation's indicators, observations, relationships, events and incidents. It takes an optional `as_of` time and leaves out anything later.

| Benefit | Why it follows |
|---|---|
| Tenant isolation | Engines cannot see rows the context did not load |
| Exact history | A past snapshot is today's engine run on yesterday's evidence |
| Safe simulation | The simulator edits a copy in memory and never touches the database |
| Reproducibility | Same context, same version, same answer |

The cost is memory. The approach suits up to about 50,000 relationships per organisation. Past that, the context can load a neighbourhood around the focus instead.

## Investigation pipeline

`services/investigation.py` runs six stages and writes each one's status, duration and result as it happens. The interface polls that record, so progress on screen is progress in the database.

- **Claiming.** A worker claims an investigation by moving it from `queued` to `running` in one statement. Running a task twice is harmless.
- **Failure.** One broken source is recorded as failed and the rest continue. If a stage fails, completed stages are kept.
- **Pivoting.** The pipeline follows links two rings out, with a cap of 14 records per ring.

## Data model

```mermaid
erDiagram
  ORGANIZATION ||--o{ USER : has
  ORGANIZATION ||--o{ INDICATOR : owns
  ORGANIZATION ||--o{ ASSET : owns
  INDICATOR ||--o{ THREAT_OBSERVATION : "described by"
  INTELLIGENCE_SOURCE ||--o{ THREAT_OBSERVATION : publishes
  EVIDENCE_RECORD ||--o{ THREAT_OBSERVATION : supports
  INDICATOR ||--o{ INDICATOR_RELATIONSHIP : "linked by"
  INDICATOR ||--o{ RISK_ASSESSMENT : "scored in"
  INDICATOR ||--o{ INVESTIGATION : "examined in"
  INVESTIGATION ||--o{ INVESTIGATION_REPORT : produces
  INCIDENT }o--o{ INDICATOR : involves
  INCIDENT ||--o{ THREAT_EVENT : contains
  ASSET ||--o{ THREAT_EVENT : "affected by"
  EVIDENCE_RECORD ||--o{ THREAT_EVENT : supports
  ORGANIZATION ||--o{ AUDIT_LOG : records
```

Keys are UUIDs and times are UTC. JSON columns use JSONB on PostgreSQL.

## Audit chain

Each audit entry stores the hash of the one before it, so an edited or deleted entry breaks the chain from that point. Writers are serialised per organisation by a row lock, which stops two requests from claiming the same sequence number.

## Interface

- **3D where it carries meaning.** The opening, the overview core and the attack timeline are 3D. Everything an analyst reads or edits is crisp 2D.
- **One shader language.** The landscape, light path, towers and core share a set of uniforms. Light on the terrain is computed from the lit part of the path, so it needs no scene lights.
- **Cost control.** Terrain is one instanced draw call. Scenes load on demand and stop rendering when hidden. Phones and weak GPUs get fewer tiles and no bloom.
- **Colour has rules.** Orange marks active intelligence, red marks findings confirmed by two or more sources, and cyan marks secondary signals such as predictions and simulations. Shape or border style always repeats the meaning.

## Decisions

| Decision | Reason |
|---|---|
| NetworkX before Neo4j | The demo graph is small and algorithms matter more than storage. Results do not depend on the store |
| SQLite by default | Anyone can run the project with one command. The same tests pass on PostgreSQL |
| Rules-based copilot fallback | The feature works without a paid key, and cites the same evidence |
| Seed through the real pipeline | Demo results come from the engines, never from hand-written output |
| Synthesised sound | No audio files, downloads or licences |
