# Release platform (pluggable; choice pending)

The platform has not been chosen yet. The factory is built so that this choice can be made
later without changing anything upstream, because every project hands over the same
**release contract**.

## Release contract (what every approved project delivers)
1. An OCI image in a registry, referenced **by digest**, distroless and non-root.
2. A cosign signature plus a CycloneDX SBOM attestation and SLSA provenance (from CI).
3. `deploy/app.yaml`, a platform-neutral descriptor:
   ```yaml
   name: <project>
   image: ghcr.io/org/<project>@sha256:...
   port: 8080
   health: { liveness: /healthz, readiness: /readyz }
   resources: { cpu: "250m", memory: "256Mi" }
   env: [PORT]                 # non-secret configuration
   secrets: [DATABASE_URL]     # names only; values live in the secret manager
   egress: [postgres]          # allow-list (SMB-RUN-5)
   public: true                # behind TLS ingress + WAF
   data_classification: personal|health|internal|public
   ```
4. `RUNBOOK.md`, and a PASS `approval.md` whose decision ID is in `decisions.jsonl`.

An **adapter** in `platform/adapters/<target>/` turns `app.yaml` into the target's native config.
Whatever the target, the platform must:
- **Verify before it runs anything**: reject images that aren't signed by the factory CI identity or that lack an SBOM
  (Kyverno/Sigstore policy-controller on Kubernetes, or the equivalent elsewhere).
- **Apply patches without human toil**: when Renovate merges a patch and CI publishes a new signed digest, roll
  it out automatically (GitOps), with automatic rollback on failed health checks.
- **Rescan continuously**: images in production are rescanned daily against new CVEs, and an alert
  triggers a factory rebuild.
- **Isolate**: one namespace or project per app, default-deny network, and secrets from a vault.
- **Keep a release trail**: every deployment records image digest → approval decision ID → commit.

## Options

| | A. Self-hosted K8s + GitOps | B. Managed EU cloud containers | C. Simple PaaS |
|---|---|---|---|
| Examples | Talos/RKE2 + Argo CD + Kyverno, on-prem or an EU IaaS | Azure Container Apps / AWS ECS / GCP Cloud Run in EU regions | Fly.io, Render |
| Data residency and control | Full | Good (EU region plus a DPA) | Weaker; check the DPA |
| Signature enforcement at deploy | Native (Kyverno / policy-controller) | Partial or DIY | Mostly DIY |
| **Ops patch burden** (key criterion) | **Highest**: you patch the cluster, nodes and add-ons | **Low**: the provider patches the runtime | Lowest |
| Lock-in | Low | Medium | Medium |
| Fit for public sector or health data | Strong | Strong, if approved | Usually not |

### Recommendation (for discussion)
For an organisation that handles health or personal data, and given the prime directive (less patch toil):
**B, managed EU-region containers, with A-style controls added**. That means a GitOps repository, an admission
policy that verifies signatures (or a pre-deploy verification step), managed Postgres and a managed secret
store. Self-hosting Kubernetes (A) moves the patch burden onto your own ops team, which is the cost this factory
is designed to reduce. Choose A only if regulation or sovereignty rules out managed services.

**Questions to settle before building an adapter:** Is there an existing approved cloud tenant or data
centre? What classification of data will the first projects handle? Who operates production (team,
on-call)? Is there an existing identity provider (for app authentication and SSO)?

When decided, ask Claude: *"Build the platform adapter for <choice>"*. It will add
`platform/adapters/<target>/`, an infrastructure-as-code bootstrap and a `/factory-release` command, and record
the choice as an ADR in `platform/adr/`.
