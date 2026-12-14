# Changelog: software-factory plugin

CI publishes a patch version automatically whenever a packaged file changes; such releases get an
automatic entry at the top. Planned changes are listed here by the maintainer with their version.

## 1.1.0
- Native Windows support: Windows 11 on x64 with Git for Windows (Windows on Arm is untested). Every hook
  command starts with `bash`, so the scripts also run without an executable bit; paths are compared in one
  canonical form (drive letters, backslashes, letter case, `.`/`..`, and on Windows trailing dots and spaces,
  `::$DATA` and 8.3 short names); files with CRLF line endings hash and chain as their LF content.
- The guard has a deadline shorter than its hook timeout: a call it cannot decide in time is blocked, never
  let through. `/factory-new` and `/factory-run` check that the guard is running before they write anything.
- `/factory-preflight` supports Windows, checks the minimum Git for Windows, jq and Node.js versions, and offers
  to install what is missing (winget on Windows, Homebrew or the Node.js installer on macOS) only after you agree.
- `/factory-preflight` checks semgrep, gitleaks and trivy against the versions the static scans pin (no review
  starts without them) and, on Windows and macOS, offers to install them for you only, after you agree: gitleaks
  and trivy from their GitHub releases, each download checked against its expected SHA-256; semgrep in a private
  Python environment (Python 3.14 is installed first if needed). A new session finds them without any PATH change.
- `/factory-preflight` ends with "Preflight passed with warnings" when it printed any warning, so a missing
  scanner is not hidden behind a plain "passed".
- Windows support is new and untested: nobody has run the Windows Desktop check (the factory in the Claude
  desktop app on Windows), and the Windows acceptance tests of the safety guard are not a release gate yet, so
  they do not run before a release. `/factory-preflight`, this README and the setup guide say so on Windows and
  point to "Something went wrong on Windows" in the setup guide. The notice ends with the release that commits
  the first passed Windows Desktop check record.
- Project names that Windows reserves (`con`, `prn`, `aux`, `nul`, `com1`-`com9`, `lpt1`-`lpt9`) are refused.
- The release branch carries `.gitattributes` (`* -text`), so a Windows clone keeps the committed bytes.

## 1.0.0
- First release: the factory pipeline (10 agents, `/factory-new`, `/factory-run`, `/factory-status`,
  `/factory-trace`), the role guard, the audit hook and the decision recorder as a Claude Code plugin
  that works in any folder, plus `/factory-preflight`.
- The role guard and the audit hook always run, also in a clone of the factory repository (each call is
  recorded once); agents may not change the folder's `.claude/`, `~/.claude/` or the plugin's own files.
  The guide says what the guard does not do and recommends Claude Code's sandbox as a hard boundary.
- Each release is a signed commit on `plugin-release` with a signed tag `software-factory-v<version>`. The
  guide shows how to pin a version and how to verify a release before installing it.
