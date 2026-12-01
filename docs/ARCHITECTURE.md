# Delivery, compatibility and security

```mermaid
flowchart LR
  P[Authenticated MCP Poll] --> T[One SQLite transaction]
  T --> C[Commit cursor and deduplicated outbox]
  C --> D[Check existing Session and authorized sandbox]
  D --> R[Persist dispatching and stable message ID]
  R --> I[DSH followup and flush]
  I --> A[Record delivered]
```

The database retains normalized local rule configuration, enabled state, cursors, gap counters, dedup hashes, durable pending items and delivery attempts. It uses SQLite `synchronous=FULL`, rollback journal and an exclusive single-writer connection. A poll response commits filtered items and its cursor atomically. A transaction failure leaves the previous cursor available. Capacity pressure pauses cursor advancement. A server `truncated` result increments the durable gap counter. Stale or revoked cursor errors block the rule for operator review.

`pending` means staged locally. `dispatching` means dispatch intent and a stable DSH message ID were committed before calling `followup`. After native consumption is visible in the Session log and a subsequent DSH Session flush succeeds, `delivered` acknowledges durable handoff and says nothing about task success. `rejected` covers invalid projected Issue fields, observation-only rules or an explicitly removed native inbox message. Busy, archived, absent or policy-mismatched Sessions keep work pending. Remount reads the same database. Recovery reconciles the stable ID against the native inbox and Session log, acknowledges consumed input and wakes queued input if eligible. With no durable evidence it retries with the same ID. Unknown outcomes or crashes between the independent SQLite and DSH stores can cause duplicate effects. Agent tasks should be idempotent. Remote servers can lose events outside their replay retention window.

Endpoint options are HTTPS or loopback HTTP. Redirects and credentials in the URL authority, query or fragment are rejected. The bearer reference resolves through the DSH store or process environment. Use `/mcp` without a secret in the URL path. Authorization headers, remote titles, issue bodies, sender names and URLs are excluded from the outbox and model input. The Issue projection retains only the exact operator-authorized repository, the literal `opened`, a validated positive issue number and operator-approved label slugs. Payloads cannot select Session, workspace, credentials, permission mode or the task template. Use a dedicated Session with scoped tools, sandbox, and approvals appropriate to the task. A benign-looking event is not authorization to run commands or change scope.

The transport rediscovers after transient failures, uses capped exponential backoff and jitter, honors `Retry-After`, respects server polling intervals and aborts requests on cancellation or unload. Authentication or unsupported-method failures stay blocked until administrative restart or resume. Cancelling persists disabled state and preserves queued work. Already submitted DSH turns follow normal DSH lifecycle. Removing the route from active configuration prevents it from waking anything on restart.

This preview requires the current DSH `0.2.2-rc.5` API and Node 24's SQLite module, which is experimental in the tested runtime. It supports Streamable HTTP Poll only. It is a single Host database, without distributed leases, OAuth, push, webhook receiver, automatic retention, queue migration from 0.1, or a UI. Terminal rows are retained for deduplication. Back up the closed database and inspect size periodically. Hosts must explicitly reopen the intended Session before pending work can dispatch. Platform verification is recorded separately for each candidate. The state file must stay outside subscribed workspaces. A stuck credential resolution can be cancelled without holding the database open. Poll cursors are opaque and limited to 128 KiB within a 512 KiB response.
