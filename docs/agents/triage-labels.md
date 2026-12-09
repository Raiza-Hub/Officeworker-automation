# Triage Labels

The five canonical triage roles and the label strings this repo uses for them. Every triaged issue carries exactly one category role (`bug` / `enhancement`) and one state role (the five below).

| Role (canonical) | Label string | Meaning |
|---|---|---|
| `needs-triage` | `needs-triage` | Maintainer needs to evaluate the issue |
| `needs-info` | `needs-info` | Waiting on the reporter for more information |
| `ready-for-agent` | `ready-for-agent` | Fully specified (agent brief attached), ready for an AFK agent |
| `ready-for-human` | `ready-for-human` | Needs human implementation (judgment calls, external access, design decisions) |
| `wontfix` | `wontfix` | Will not be actioned (already implemented or rejected) |

Category roles use GitHub's built-in labels `bug` and `enhancement` (already present in every new GitHub repo).

## State machine

- Unlabeled issue → `needs-triage` (first stop)
- `needs-triage` → `needs-info` | `ready-for-agent` | `ready-for-human` | `wontfix`
- `needs-info` → back to `needs-triage` once the reporter replies
- The maintainer can override at any time; unusual transitions are flagged before acting.

A ticket is agent-grabbable when it carries `ready-for-agent` and all its native blockers are closed.
