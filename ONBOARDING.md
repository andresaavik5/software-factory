# Onboarding a VAIVA engineer

Plan about 2 hours. At the end `bin/vaiva doctor` passes and you have done the practice intake.

1. Get the engineer role (an administrator adds you to the Entra ID group) and membership of the
   managed GitLab group.
2. Install the pinned Claude Code version from `vaiva.lock.json`, rootless Podman and the AWS CLI.
   Sign in with your personal SSO role (`aws sso login --profile vaiva-sso`) and use Bedrock in an EU
   region (`CLAUDE_CODE_USE_BEDROCK=1`, `AWS_REGION=eu-north-1`).
3. Create a personal SSH signing key, configure git (`gpg.format ssh`, `user.signingkey`,
   `commit.gpgsign true`) and add the key to GitLab as a signing key. Store your personal GitLab token
   in a credential helper configured in your **global** git config (for example
   `git config --global credential.helper osxkeychain`, then `git credential approve`). The workbench
   ignores system and repository git config when it reads the token, so a helper that only Xcode's
   system config names is not used.
4. Check out the latest release tag of this repository. Sign in to the panel API with
   `bin/vaiva login` (pipe the access token in).
5. Read the device declaration: no cluster or registry credentials on this device, VAIVA work only on
   this managed device. Accept it with `bin/vaiva doctor --accept-declaration`, then run
   `bin/vaiva doctor` until every check passes.
6. Practice intake: run a full onboarding of `samples/practice-app/` following PROCESS.md, from
   `/vaiva-start` to `bin/vaiva publish`, against the practice project in the panel.
