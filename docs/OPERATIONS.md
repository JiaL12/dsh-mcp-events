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
## 人工处置积压

在订阅详情中先查看待投递数量和历史回执。暂停后可预览该订阅尚未尝试交接的事件数和批次数。确认后，这些记录进入终态，历史原因是 `operator-discarded`。一个合并批次的任何成员已有交接记录，整批都会保留。重新启用之前，核对仍在跟踪的宿主消息和上游能回放的时间范围。

队列已满时，未提交页面的游标仍停在上一次持久化的位置。恢复处理能力后，上游可以从这里重放。若显示 `STORAGE_FULL`，先恢复数据库所在盘的可写空间，再查看重连与游标状态；清理显示历史不会自动缩小 SQLite 文件。遇到已交接却结果未知的任务，使用原生消息 ID 对照 Session、产物和业务端回执，保持其唤醒额度和去重记录。

SQLite 遇到磁盘或数据库容量不足时可能自动回滚整笔事务。插件保留原始存储错误，随后从最后一次已提交游标继续。回归测试通过限制测试库的最大页数，实际触发 SQLITE_FULL，解除限制后复读同一页并重启核对事件。[SQLite 事务错误行为](https://sqlite.org/lang_transaction.html#response_to_errors_within_a_transaction)
