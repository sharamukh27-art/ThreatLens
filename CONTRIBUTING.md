# Contributing

## Set up

Run `./start.sh`. The interface reloads as you edit.

## Before you open a pull request

```bash
cd backend && .venv/bin/python -m pytest
cd frontend && npm run build
```

To repeat the backend tests on PostgreSQL, set `TEST_DATABASE_URL` to an empty database.

## Conventions

- **Engines stay pure.** They read from an `IntelContext` and return data. HTTP belongs in `api/`, writes belong in `services/`.
- **Every relationship has provenance.** Store its origin, confidence and evidence.
- **Label certainty.** New derived output needs one of the existing labels, or a reason for a new one.
- **Never invent intelligence.** Missing data is reported as missing.
- **Synthetic data stays synthetic.** Use `.test` or `.example` names and documentation address ranges.
- **Version the models.** Changing a weight or formula means changing the engine's version.
- **Respect reduced motion.** Every animation needs a still equivalent.

## Adding an intelligence source

1. Add an adapter in `backend/app/integrations/live.py` that returns a `ProviderResult`.
2. Add its host to `ALLOWED_HOSTS` in `security/netguard.py`.
3. Test success, no record, rate limit and failure with a mock transport.
