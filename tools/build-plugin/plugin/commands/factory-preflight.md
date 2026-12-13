---
description: Check that this machine has what the software factory needs (bash, jq, git, Node LTS; on Windows Git for Windows; optional scanners)
---

Run the factory preflight check and show me its output unchanged:

`bash "${CLAUDE_PLUGIN_ROOT}/scripts/preflight.sh"`

If it passes, say so in one line. Warnings are optional tools: the factory works without them, but the security
reviewer is weaker. A warning about Windows on Arm means that platform is untested; carry on.

If it fails, tell me in plain words, one line per problem, what is missing or too old. Then help me install it,
with my consent:

1. **Windows or macOS, jq or Node.js missing or too old.** Ask me in plain words whether you should install it
   for me now. Only if I say yes, run the one pinned command that the preflight printed for that tool and nothing
   else: on Windows `winget install --exact --id jqlang.jq` or `winget install --exact --id OpenJS.NodeJS.LTS`
   (or the `winget upgrade --exact --id …` it printed); on macOS with Homebrew `brew install jq` or
   `brew install node@26`. Claude Code then shows its permission prompt, which I must approve too. Never change
   the command, add options, or install anything the preflight did not print.
2. **macOS without Homebrew, Node.js missing.** Ask me first. Only if I say yes and approve each permission
   prompt: download the Node.js 26 LTS macOS installer (`.pkg`) that the preflight names, from
   https://nodejs.org only, into a new temporary folder (for example `curl -fLO` the `.pkg` link of the
   current Node.js 26 LTS release listed on https://nodejs.org/en/download). Check it with
   `pkgutil --check-signature <file>.pkg`. It must say the package is signed with a "Developer ID Installer"
   certificate of the Node.js publisher and that the signature is trusted by Apple. If it is not, delete the file
   (`rm <file>.pkg`), tell me, and stop. If it is, open it in the macOS Installer (`open <file>.pkg`); I click
   through the Installer and enter my password there. Inside a factory workspace the guard blocks downloads;
   then give me the download page instead, or ask me to run `/factory-preflight` in a new, empty folder.
3. **Git for Windows missing or too old** (Windows), or a tool on an older macOS without Homebrew: do not install
   it yourself. Give me the download page the preflight printed (for Git for Windows https://gitforwindows.org;
   to update, `git update-git-for-windows` or `winget upgrade --exact --id Git.Git`) and tell me to start a new
   session after installing.
4. **Linux:** instructions only. Show me the package manager command the preflight printed and the download page;
   never run it yourself.

If I say no, install nothing: give me the download page the preflight printed and the next step (install it
myself, then run `/factory-preflight` again). After any install, run the preflight again and show me the new
result. If a newly installed tool is still not found, tell me to start a new session (Claude Code reads the
`PATH` when a session starts) and run `/factory-preflight` again.
