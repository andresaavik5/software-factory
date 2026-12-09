# Runbook: <project>
## Deploy
## Roll back
## Urgent security patch (target: < 1 h)
1. Renovate opens a PR, or bump the version manually → 2. CI goes green (tests, scans, SBOM, signing) → 3. auto-merge → 4. the platform rolls out the signed image → 5. verify /healthz and the version endpoint.
## Rotate secrets
## Runtime end-of-life plan (Node LTS, Postgres)
## Contacts / escalation
