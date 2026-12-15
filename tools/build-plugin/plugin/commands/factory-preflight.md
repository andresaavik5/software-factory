---
description: Check that this machine has what the software factory needs (bash, jq, git, Node LTS; on Windows Git for Windows; the pinned security scanners) and offer to install what is missing
---

Run the factory preflight check and show me its output unchanged:

`bash "${CLAUDE_PLUGIN_ROOT}/scripts/preflight.sh"`

If it passes, say so in one line. A warning about gh, syft or cosign is an optional tool: the factory works
without it. A warning about Windows on Arm means that platform is untested; carry on. Warnings about the security
scanners (semgrep, gitleaks, trivy) matter: see **Security scanners** below.

**Intel Macs.** If the preflight prints an `info Intel Mac` line, pass it on in one plain sentence; there is
nothing for me to do. If it warns that the security scanners cannot be installed on this Mac, tell me in plain
words that reviews cannot run on this Mac, that the requirements and test stages still can, and that reviews can
run on another computer. Do not offer or run any install for it.

**Untested Windows.** If the preflight warns that Windows support is untested, explain it to me in plain words,
calmly: nobody has checked this version in the Claude desktop app on Windows yet, and the Windows tests of the
safety guard do not run before a release, so the guard is built for Windows but not yet proven there. Tell me that
I can carry on using the factory. Tell me what to watch for: a hook error message from Claude, a message that the
safety guard is not running, the factory doing something that should have been blocked, project files appearing
outside the folder I opened, or a "path too long" error. If I see one, point me to the entry
"Something went wrong on Windows" in the setup guide (`docs/plugin-setup-guide.html` in the factory repository).

What that entry says to do: end that factory run there, and do not sign off, approve or release anything from it;
run `/factory-preflight` in a new session and follow what it says; report the problem by opening an issue at
https://github.com/andresaavik5/software-factory/issues (with the Windows version, x64 or Arm, the Claude app
version, the plugin version, the preflight output, what I did and what happened, and never passwords, tokens or
secrets); and continue that work on a Mac if I can until it is fixed.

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

**Security scanners (semgrep, gitleaks, trivy).** The factory checks the code with these three scanners before
every review, and it needs exactly the versions the preflight names (pinned by the factory). If the preflight
warns that one is not found or at another version, no review can start until it is installed at that version;
the requirements and test stages still work. On **Windows or macOS** the preflight prints one install command
per scanner (`bash "…/scripts/install-scanner.sh" <scanner>`) and, if semgrep needs it, a Python command
before them. Then:

1. Ask me **once**, in plain words, whether you should install them for me now. Name each scanner and the
   version to install, say that they go into the per-user folder the preflight named (for me only, no
   administrator rights, nothing else changes), and, if the preflight printed a Python command, that Python is
   installed first.
2. Only if I say yes, and I approve each permission prompt, run only the commands the preflight printed, in the
   order it printed them, each exactly as printed: first the Python command if there is one (on Windows
   `winget install --exact --id Python.Python.<version> --scope user`; on macOS with Homebrew
   `brew install python@<version>`; on macOS without Homebrew the Python macOS installer (`.pkg`) of the version it names from
   https://www.python.org only, into a new temporary folder, checked with `pkgutil --check-signature <file>.pkg`:
   it must be signed with the Developer ID Installer certificate of the Python Software Foundation and trusted by
   Apple; if it is not, delete the file (`rm <file>.pkg`), tell me and stop; if it is, open it in the macOS
   Installer, where I enter my password; inside a factory workspace the guard blocks downloads, so then give me
   the download page instead), then each `install-scanner.sh` command. Never change a command, add options, or
   install a scanner any other way (no Homebrew, winget, pipx or downloads by hand).
3. If an install says the safety check failed (the SHA-256 of the download did not match), tell me that in plain
   words. Do not try another source and do not get around the check; suggest trying again later and reporting
   it to the factory maintainer if it keeps failing.
4. Afterwards, run the preflight again and tell me, for each scanner, that it is installed at the pinned version
   (or what is still wrong).

If I say no, install nothing. Tell me that no review can start until the scanners are installed, and that I
can run `/factory-preflight` again at any time to install them. When the factory moves to newer scanner
versions, `/factory-preflight` asks again. On **Linux**, show me the steps the preflight printed; never run
them yourself.
