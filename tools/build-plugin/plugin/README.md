# Software factory plugin: install and use

The `software-factory` plugin gives you the factory pipeline in any folder, in Claude Code and in the
Code tab of the Claude desktop app: the `/factory-new`, `/factory-run`, `/factory-status` and
`/factory-trace` commands, the 10 pipeline agents, the role guards and the hash-chained decision trail.
It behaves like a clone of the factory repository. Your projects stay in the folder you open, under
`projects/<name>/`; nothing is written into the plugin folder.

Supported: macOS and Linux (on Windows, use WSL). The VAIVA workbench is not part of this plugin.

## 1. Install
Run these two commands once, in a terminal:

    claude plugin marketplace add https://github.com/andresaavik5/software-factory.git#plugin-release
    claude plugin install software-factory@terk

The plugin is installed for your user, so every Claude Code session on this machine loads it,
including the Code tab of the Claude desktop app. Restart open sessions to pick it up.
The `plugin-release` branch holds only the built plugin, published by the factory's CI.

## 2. Preflight
Open Claude Code (or the desktop app's Code tab) in the folder you want to work in and run:

    /factory-preflight

It lists bash, jq, git and Node.js with their versions, warns about missing optional scanners
(gh, semgrep, gitleaks, trivy, syft, cosign) and states the minimum Claude Code version. Install
anything it reports as missing before you start.

## 3. Your first project
In an empty folder (or any folder you keep your factory projects in):

    /factory-new shopping-list A shared shopping list for a household
    /factory-run shopping-list
    /factory-status shopping-list
    /factory-trace shopping-list

The project is created in `projects/shopping-list/` of that folder. Project names use lowercase
letters, digits and hyphens. If another plugin has a command with the same name, use the full name,
for example `/software-factory:factory-run shopping-list`.

Data stays on your machine: the factory sends nothing anywhere itself. Model traffic follows your own
Claude configuration. Recommended: use an EU-region endpoint for the model (for example Amazon
Bedrock in an `eu-*` region or Google Vertex AI in a `europe-*` region), as the factory does by default.

## 4. Update
Patches are published automatically when the factory changes. To get the newest version:

    claude plugin marketplace update terk
    claude plugin update software-factory@terk

Then restart Claude Code. Your projects are not touched by an update.

## 5. Uninstall

    claude plugin uninstall software-factory@terk
    claude plugin marketplace remove terk

Your projects under `projects/` stay where they are.
