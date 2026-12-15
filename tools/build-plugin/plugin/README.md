# Software factory plugin: install and use

The `software-factory` plugin gives you the factory pipeline in any folder, in Claude Code and in the
Code tab of the Claude desktop app: the `/factory-new`, `/factory-run`, `/factory-status` and
`/factory-trace` commands, the 10 pipeline agents, the role guards and the hash-chained decision trail.
It behaves like a clone of the factory repository. Your projects stay in the folder you open, under
`projects/<name>/`; nothing is written into the plugin folder.

Supported: macOS, Linux and Windows 11 on x64 (native, with Git for Windows<!-- windows-untested -->; Windows support is untested for now, see the Windows section below<!-- /windows-untested -->; Windows on Arm is untested).
The VAIVA workbench is not part of this plugin.

On Windows, Claude Code runs the plugin's hooks and scripts with the bash that comes with
[Git for Windows](https://gitforwindows.org). Install it first, with the default options. The step-by-step
setup guide for the Claude desktop app, with separate Windows and Mac paths, is `docs/plugin-setup-guide.html`
in the factory repository.

<!-- windows-untested -->
## Windows: untested for now
Windows support is untested: nobody has checked this version in the Claude desktop app on Windows yet, and the
Windows tests of the safety guard do not run before a release. The factory and its guard are built for Windows,
and CI builds the plugin and runs the preflight on Windows, but nobody has proven yet that the guard protects
there as it does on a Mac. You can carry on using it.

Watch for: a hook error message from Claude, a message that the safety guard is not running, the factory doing
something that should have been blocked, project files appearing outside the folder you opened, or a "path too
long" error. If you see one, follow the steps in
[Something went wrong on Windows](https://github.com/andresaavik5/software-factory/blob/main/docs/plugin-setup-guide.html#windows-problems)
in the setup guide: stop that run, run `/factory-preflight` in a new session, and report the problem as an issue
at https://github.com/andresaavik5/software-factory/issues. This section goes away once someone has checked the
factory on Windows.
<!-- /windows-untested -->

## 1. Install
Run these two commands once, in a terminal (on Windows: in Git Bash, PowerShell or Command Prompt):

    claude plugin marketplace add https://github.com/andresaavik5/software-factory.git#plugin-release
    claude plugin install software-factory@terk

The plugin is installed for your user, so every Claude Code session on this machine loads it,
including the Code tab of the Claude desktop app. Restart open sessions to pick it up.
The `plugin-release` branch holds only the built plugin, published by the factory's CI. Each release
is a signed commit with a signed tag `software-factory-v<version>`. Check the signature before you
install (section 1b).

### 1a. Pinned install (one fixed version)
To stay on one release instead of following new ones, add the marketplace from its version tag. The
list of versions is in the plugin's `CHANGELOG.md`.

    claude plugin marketplace add https://github.com/andresaavik5/software-factory.git#software-factory-v1.0.0
    claude plugin install software-factory@terk

`claude plugin marketplace update terk` and `claude plugin update` keep this version, because a tag
never moves. To follow new releases again, switch back to the release branch:

    claude plugin marketplace remove terk
    claude plugin marketplace add https://github.com/andresaavik5/software-factory.git#plugin-release
    claude plugin install software-factory@terk

### 1b. Verify a release before you install it
Releases are signed by the factory's CI with gitsign (Sigstore keyless signing). The release identity is
the workflow `https://github.com/andresaavik5/software-factory/.github/workflows/ci.yml@refs/heads/main`,
and the issuer is `https://token.actions.githubusercontent.com`. With git and
[gitsign](https://github.com/sigstore/gitsign) installed, check a version tag, or the newest release
commit on `plugin-release`:

```
git clone --quiet --branch software-factory-v1.0.0 https://github.com/andresaavik5/software-factory.git sf-check
cd sf-check
gitsign verify-tag \
  --certificate-identity "https://github.com/andresaavik5/software-factory/.github/workflows/ci.yml@refs/heads/main" \
  --certificate-oidc-issuer "https://token.actions.githubusercontent.com" software-factory-v1.0.0
gitsign verify \
  --certificate-identity "https://github.com/andresaavik5/software-factory/.github/workflows/ci.yml@refs/heads/main" \
  --certificate-oidc-issuer "https://token.actions.githubusercontent.com" HEAD
```

For the release branch, clone with `--branch plugin-release` and run only the second command.
Both commands must report a good signature from that identity. If either one fails, or reports any
other signer, do not install that release. Tell the factory maintainer.

On Windows, run the same commands in Git Bash (installed with Git for Windows), with gitsign on its `PATH`.
The output and the rule are the same as on macOS and Linux.

## 2. Preflight
Open Claude Code (or the desktop app's Code tab) in the folder you want to work in and run:

    /factory-preflight

It lists bash, jq, git and Node.js with their versions (on Windows also Git for Windows), checks semgrep,
gitleaks and trivy against the versions the static scans need (the reviews do not start without them) and offers
to install them, warns about missing optional tools (gh, syft, cosign) and states the minimum Claude Code version.
Install anything it reports as missing or at another version before you start.
On a Mac with an Intel processor, semgrep 1.182.0 is used instead of the newer version, because newer semgrep
versions are not published for Intel Macs; reviews still run there, and the project's CI scans with the newer version.

## 3. Your first project
In an empty folder (or any folder you keep your factory projects in):

    /factory-new shopping-list A shared shopping list for a household
    /factory-run shopping-list
    /factory-status shopping-list
    /factory-trace shopping-list

The project is created in `projects/shopping-list/` of that folder. Project names use lowercase
letters, digits and hyphens. If another plugin has a command with the same name, use the full name,
for example `/software-factory:factory-run shopping-list`.

Data stays on your machine: the factory sends nothing anywhere itself. Publishing the status page or
the requirements page as a Claude artifact is opt-in, and only you can opt in: ask Claude, for example
"publish the requirements page of shopping-list". It confirms with you, records your answer as a decision
and stores the opt-in in your own settings (`~/.config/software-factory/publish.json`), not in the
folder, so files in a cloned repository can never switch publishing on. Claude publishes only to an
artifact you own.

The role guard keeps each agent to its own job and keeps agents out of the folders that control the
factory itself: the folder's `.claude/`, your `~/.claude/` and the plugin's own files. A `.claude/` folder
inside a project (`projects/<name>/…/.claude/`) is part of what you build and stays writable. The guard
is a guardrail against mistakes, not a sandbox: it reads each command's text, so an agent that builds a
path at run time can get past it. The locked acceptance tests, the independent reviews, the approval gate
and your approval of every merge are the backstops. For a hard boundary, also turn on Claude Code's
sandbox for shell commands (`/sandbox`) and add `"permissions": { "deny": ["Edit(~/.claude/plugins/**)",
"Edit(~/.claude/settings*.json)"] }` to your `~/.claude/settings.json` (or `Edit(~/.claude/**)` if you do
not use Claude's memory files there).

Model traffic follows your own Claude configuration. Recommended: use an EU-region endpoint for the model (for example Amazon
Bedrock in an `eu-*` region or Google Vertex AI in a `europe-*` region), as the factory does by default.

## 4. Update
Patches are published automatically when the factory changes. When the supported Claude Code version
changes, a maintainer first checks the release in the Claude desktop app. To get the newest version:

    claude plugin marketplace update terk
    claude plugin update software-factory@terk

Then restart Claude Code. Your projects are not touched by an update. When an update moves the security
scanners to newer versions (at most once a month), `/factory-preflight` offers to install them again.

## 5. Uninstall

    claude plugin uninstall software-factory@terk
    claude plugin marketplace remove terk

Your projects under `projects/` stay where they are. The security scanners that `/factory-preflight`
installed for you stay too; to remove them, delete `~/.local/share/software-factory/scanners` (macOS, Linux) or
`%LOCALAPPDATA%\software-factory\scanners` (Windows).
