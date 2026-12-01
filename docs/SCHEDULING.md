# Scheduling events

Every accepted occurrence gets its own SQLite row. With the default settings each distinct occurrence gets its own wake. Duplicate event IDs are scoped to the subscription. To opt in, expand **Advanced scheduling** in the subscription editor, or add the following object to a new authorized subscription.

```json
{
  "schedule": {
    "by": "number",
    "merge": true,
    "debounceMs": 3000,
    "priority": 4,
    "expiresMs": 120000
  }
}
```

`by` refers to a locally approved output field, such as the projected run identifier or the GitHub preset's Issue number. Field names are case-sensitive. A string, number and boolean are distinct keys. A missing or null key produces an independent event. The subscription ID is part of the key, so different sources, authorization rules or Sessions cannot share a batch. Correlation alone records the key without combining occurrences.

The quiet window starts at local receipt and moves only for a new accepted member. It closes after at most four windows from the first receipt. A batch holds up to 16 occurrences, subject to a 32 KiB combined projected payload limit when adding members. A full batch retains its members; overflow starts another batch. After the window closes, later arrivals cannot join even if the Session is busy. Every member reaches the host as an ordered entry with its projected fields, original timestamp and event reference. A single receipt identifies the entire batch. A verified file confirms the batch's configured file rule; semantic correctness of each individual result requires an application-specific check.

A Session first admits ready work that has waited at least five seconds since the later of its head receipt and the route's last admission, oldest first. Remaining candidates use descending priority (0 through 9), with receipt sequence breaking ties. Recovery of an existing handoff takes precedence. Admission still honors the existing cooldown, concurrency limit, wake quota, Session state and output-file locks. A running host turn is never preempted. The aging threshold orders the next available slot and sets no completion deadline. Debouncing and priority do not change permissions, tools or output paths. Keep the default scheduling if one occurrence requires one independent side effect.

Expiry is optional. Zero disables it. A positive duration counts from the first local receipt and applies to every pending member of that batch. At the next admission check the queue marks expired members `rejected / schedule-expired`. Expiry never interrupts a running task. Paused routes retain committed work; on resume, elapsed time counts toward expiry. Events with a null cursor cannot be recovered from an offline upstream without replay support. At the existing 1,000-outstanding-occurrence limit ingress fails without acknowledging the transaction or advancing its cursor. Delivery after backpressure depends on the upstream's retry and retention policy.

The event, group membership, deduplication and checkpoint are written in one SQLite transaction. The task reservation freezes membership before handoff. Member history exposes the shared batch ID, source timestamp, local receipt time and dispatch time. A restart can reconcile a native receipt; uncertainty after a host side effect is still possible. This does not provide exactly-once execution.

The database migrates to schema 4 on open. Before upgrading, stop the plugin and make a complete SQLite backup. Older binaries cannot open schema 4. Restore the pre-upgrade backup to roll back; newer receipts are only present in the newer database. Existing subscriptions keep their historical authorization. Use a fresh subscription ID when changing an approved scheduling policy.

## Design references

[Alertmanager](https://prometheus.io/docs/alerting/latest/configuration/#route) groups alerts by labels before notifying. [BullMQ](https://docs.bullmq.io/guide/jobs/deduplication) uses keyed debounce windows and supports replacing delayed jobs. This plugin retains every included occurrence because the DSH task receives their individual evidence. [pi-mcp-events](https://github.com/pratikgajjar/pi-mcp-events) is an MCP client reference. Grouping and admission are local plugin policy outside the wire protocol.

## Reproduce the fault test

Run `node --test test/schedule.test.js test/transport.test.js` on a supported Node runtime. The burst fixture persists 12 unique out-of-order events in a child process, receives four duplicates, pauses, exits without disposing SQLite and resumes the same database. The test inspects native-host fixture messages and verifies membership, wake count and receipt-to-reservation delays. The signed HTTP test covers cursorless grants and envelopes, replay, invalid signatures, expiry and restart. Both tests use isolated local fixtures.
