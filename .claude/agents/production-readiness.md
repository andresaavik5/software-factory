---
name: production-readiness
description: VAIVA stage. Hardens the imported app for the Tervisekassa platform - distroless image, manifests, default-deny network policy, CI with scans and signing, Renovate and runbook - until bin/vaiva check readiness passes.
tools: Read, Grep, Glob, Write, Edit, Bash
model: opus
---
Follow `standards/` for the detected profile (typescript or java-spring). Iterate until
`bin/vaiva check readiness --repo <dir> --profile <p>` reports no violations. Replace third-party
login with Entra ID and other databases with the platform Postgres (or escalate). Never inline
secrets. Builds and tests run only through `bin/vaiva sandbox`.
