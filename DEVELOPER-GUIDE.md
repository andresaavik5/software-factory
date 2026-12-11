# Developer guide: the VAIVA developer kit

Developers can check an app before handing it to VAIVA. The kit needs no VAIVA credentials and
contacts no VAIVA service.

## Install (one command)
    claude plugin marketplace add https://github.com/tervisekassa/vaiva-factory.git#kit-release && claude plugin install vaiva-dev@vaiva

The `kit-release` branch holds the assembled kit (plugin, `bin/vaiva-dev`, rules and standards). The
factory release job rebuilds and publishes it on every release tag, so `claude plugin marketplace
update vaiva` picks up patches.

## Use
- `bin/vaiva-dev doctor --json`: checks Claude Code, a rootless container runtime and the kit images.
- `bin/vaiva-dev check --repo . --json`: seven self-checks (stack, egress, secrets, pinning, sbom,
  tests, standards) with the same rules as VAIVA; writes `.vaiva-report/report.html`. It is a
  self-check that VAIVA repeats at intake.
- `bin/vaiva-dev capture --repo .`: drafts requirements with Claude Code, only through an approved
  EU-region endpoint (Bedrock eu-* or Vertex europe-*).
- `bin/vaiva-dev package --repo .`: writes `.vaiva/` (manifest, drafts, test inventory, check results,
  SBOM, report) and refuses if it would contain a secret.

## Kit versions
VAIVA supports the current kit minor version and the one before it. If your package is from an
older kit, the app page shows "kit outdated"; update the plugin and package again.
