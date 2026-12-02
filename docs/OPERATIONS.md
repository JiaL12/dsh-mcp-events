# Operator recovery

Use the subscription's queue counts and event history before taking action. A handoff attempt reserves the native message ID and its wake budget before the host call. An unknown result can conceal a successful external action. For a merged batch, its leader owns the native message and each member's history remains searchable.

| Situation | What to check | Operator action |
| --- | --- | --- |
| Queue at capacity or work no longer needed | Inspect pending events and the affected subscription. A rejected ingress transaction leaves its cursor at the last committed page. | To keep the work, restore the Session or correct the admission limit. To stop this pending work, pause the subscription, preview the eligible events and batches, then explicitly confirm disposal. |
| Wake budget exhausted | Compare attempted deliveries and the finite allowance. | A paused route with an exhausted finite budget can increase only its cap, up to 100, once no handoff is unresolved or held for admission. Then explicitly resume. The operator may instead dispose of pending work. |
| Access revoked | Inspect the credential reference and upstream permission. Queued data remains in SQLite. | Keep the subscription blocked or paused while fixing access. Resume revalidates the route with the upstream before new handoffs. Disposing of pending work leaves the route disabled. |
| Outcome unknown or native Session still busy | Match the reserved native message ID, Session turn, configured artifact and any business-side receipt. The observation timer does not interrupt the host. | If the Session is unavailable, restore visibility of the original Session. Let the host confirm inactivity before its reservation is released. Record any business reconciliation separately. |
| Edit or retire a subscription | Check pending work and held handoffs. Changing a stream or Session invalidates the old cursor’s meaning. | Finish or explicitly dispose of eligible pending work, then edit the paused route or remove it when drained. Bind a different stream or destination to a new subscription ID. |
| Filesystem full or database unavailable | A failed local transaction cannot safely acknowledge new input or persist an operator decision. | Restore disk space or database access first. Compare the last durable cursor and upstream replay window. Use the source system to reconcile a reported gap. |

## What confirming disposal changes

The preview shows counts for **all** eligible pending events in the selected paused subscription. A single unmerged event counts as one batch. Dispatched, held, unknown and terminal records remain in history. A merged batch qualifies only if every member is still pending and no member has ever reserved a handoff.

Confirmation checks the paused state and the exact previewed identities again inside one SQLite write transaction. A concurrent resume, change of pending membership or configuration, or failed write requires checking the queue again. Confirmed rows keep their payload (subject to the existing retention policy), deduplication key, receipt ID and batch membership, with delivery state `rejected` and reason `operator-discarded`. Upstream replays carrying the same event IDs still deduplicate. The action does not change the upstream cursor or wake allowance. Resume is a separate action; by then upstream delivery may have aged beyond its replay window.
