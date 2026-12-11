# Handover

## Run handover (FR-044)
1. Publish first: `bin/vaiva publish --run <run>` so the branch holds everything.
2. Hand over in the panel or with `bin/vaiva handover <run> --to <oid> --note "<state and next step>"`.
   The note says where the run stands. To give a claim back without a successor use `bin/vaiva release <run>`.
3. The new holder runs `/vaiva-resume` (`bin/vaiva resume <run> --repo <url> --workdir <dir>`).

## Role handover (leaving the engineer role)
- Finish or hand over every claimed run (publish, then handover).
- Ask an administrator to remove you from the engineer Entra group and the managed GitLab group.
- Remove your SSH signing key from GitLab and delete the cached panel token (`~/.config/vaiva/`).
- The successor completes ONBOARDING.md: `bin/vaiva doctor` passes and the practice intake is done.
