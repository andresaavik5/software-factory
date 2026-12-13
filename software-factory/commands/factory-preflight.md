---
description: Check that this machine has what the software factory needs (bash, jq, git, Node LTS; optional scanners)
---

Run the factory preflight check and show me its output unchanged:

`bash "${CLAUDE_PLUGIN_ROOT}/scripts/preflight.sh"`

If it fails, tell me in one line per problem what is missing and how to install it (the script says how).
Warnings are optional tools: the factory works without them, but the security reviewer is weaker.
Do not install anything yourself.
