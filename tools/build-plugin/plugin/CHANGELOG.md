# Changelog: software-factory plugin

CI publishes a patch version automatically whenever a packaged file changes; such releases get an
automatic entry at the top. Planned changes are listed here by the maintainer with their version.

## 1.0.0
- First release: the factory pipeline (10 agents, `/factory-new`, `/factory-run`, `/factory-status`,
  `/factory-trace`), the role guard, the audit hook and the decision recorder as a Claude Code plugin
  that works in any folder, plus `/factory-preflight`.
- Each release is a signed commit on `plugin-release` with a signed tag `software-factory-v<version>`. The
  guide shows how to pin a version and how to verify a release before installing it.
