# V0.6 reliability design inputs

An acknowledgement at one boundary cannot be used as proof at the next one. The benchmark records the upstream delivery schedule before starting the plugin, inspects the SQLite queue after shutdown, and compares each event with the simulated host's independent append-only wake log. A completed host turn and a verified business result remain distinct outcomes.

| Reference | Behavior established by the project | Implication for this plugin |
| --- | --- | --- |
| RabbitMQ priority queues | Strict priority in quorum queues can defer low-priority messages indefinitely. Classic queues cycle through priority queues so new high-priority arrivals cannot indefinitely interrupt an existing cycle. [Priority and resource starvation](https://www.rabbitmq.com/docs/priority#low-message-priority-and-the-resource-starvation-problem) | Measure individual subscription waits on one saturated Session. Aggregate throughput can look healthy while a maintenance subscription never runs. Retain priority for fresh work, keep recovery first, and keep existing cooldowns and authorization limits. |
| NATS JetStream | Pull batch size and the unacknowledged-message cap control work admitted ahead of consumption. Count and byte limits address different resource pressures. [Pull consumers](https://docs.nats.io/learn/jetstream/pull-consumers) | A bounded pending count needs an observable refusal at capacity and a cursor that stays behind uncommitted input. Include payload size and the cost of backlog queries when assessing a count limit. |
| BullMQ | Removing a finished job removes its job-ID-based duplicate protection. Cleanup can be limited by age and count and triggered lazily. [Auto-removal and idempotence](https://docs.bullmq.io/guide/queues/auto-removal-of-jobs) | Keep replay identities independent of removable payloads. Exclude held or ambiguous tasks. Preserve the authorization quota for an earlier wake after compacting its payload. |
| pi-mcp-events | Its per-session outbox retains accepted input until Pi persists it. A quota pauses ingress. Delivery can repeat after crashes. [Recovery design](https://github.com/pratikgajjar/pi-mcp-events/blob/main/docs/durability.md) | DSH already has a durable reservation and native receipt reconciliation. Inject faults on both sides of the host call and check the host's own receipt. A safely quarantined ambiguous handoff must be visible in the accounting. |
| SQLite | Under ordinary auto-vacuum settings, committed deletes make space reusable within the file. Returning space to the filesystem is a different operation. [SQLite PRAGMAs](https://www.sqlite.org/pragma.html#pragma_auto_vacuum) | Report database bytes, page count and freelist separately. Keep a blocking whole-database rebuild out of online processing. |

## Reproducing the saturated Session

Run from the candidate repository on a supported Node version with SQLite. Use two fresh paths on the same local disk. Each command runs until the last possible host turn has completed or a deadline expires.

```powershell
node bench/soak.mjs ../baseline ../evidence/soak/baseline
node bench/soak.mjs . ../evidence/soak/candidate-final
```

The default is 36 timed bursts, one every four seconds. The urgent subscription receives four two-member groups per burst; routine receives one two-member group every third burst. Each active subscription also receives one duplicate and one intentionally filtered occurrence in that burst. Both routes share one Session, a single concurrency slot and identical 120 ms debounce. A simulated native turn takes 1.1 seconds. This intentionally exceeds the one-second route cooldown: the urgent route is eligible again when the host becomes idle. Source timestamps within each group are reversed. Virtual delivery is a deterministic in-process MCP Poll responder; the plugin's discovery, validation, projection, queue, scheduling and receipt observation run unchanged.

`upstream.ndjson` holds the scheduled wire occurrences; `poll.ndjson` records actual returned IDs and offsets; `host.ndjson` records each delivered message ID, route and member references at the host boundary. `samples.ndjson` samples depth, RSS, cumulative process CPU and SQLite file size at approximately one-second intervals. `queue.json` is the persisted projection after disposal. `summary.json` aggregates from these ledgers and identifies missing, rejected, expired, repeated and misbound rows. The soak uses a replayable source without an outage; separate fault trials cover unreplayable loss and recovery.

Latency is local receipt to host followup invocation, measured for every eligible occurrence. The production-to-host metric includes Poll waiting too. Quantiles use nearest rank. Throughput divides distinct source occurrences, including filtered occurrences, by the full elapsed time through drain. Resource numbers include the in-process test host, RPC responder, evidence writes and monitoring. They describe this synthetic load on one machine; they are not a production capacity estimate.


After each run, independently compare the producer's complete wire sequence, expected group membership and within-group order with the two observed ledgers. The audit records SQLite page counts and fingerprints the supplied source tree. Check the source modification times against ledger creation before attributing a result to a checkout.

```powershell
node bench/soak-audit.mjs ../evidence/soak/baseline ../baseline
node bench/soak-audit.mjs ../evidence/soak/candidate-final .
```

## Observed effect in the paired run

Both implementations received 408 deliveries containing 360 unique occurrences, rejected the same 48 by filter, and woke the host 156 times for 312 eligible members. The post-run verifier reproduced every expected group and member order. No eligible occurrence disappeared and no group produced a second wake. Both drained completely.

| Metric | be162c2 | V0.6 after the hot-key index change |
| --- | ---: | ---: |
| Duration including drain | 205.229 s | 201.777 s |
| Urgent / routine admissions during the 140 s input window | 107 / 0 | 97 / 12 |
| First routine wake after production started | 188.140 s | 5.750 s |
| Routine receipt-to-wake P50 / P95 / P99 | 122.903 / 187.654 / 187.654 s | 5.370 / 5.903 / 5.903 s |
| Urgent receipt-to-wake P50 / P95 / P99 | 23.928 / 43.055 / 45.372 s | 31.861 / 54.836 / 57.143 s |
| All receipt-to-wake P50 / P95 / P99 | 25.712 / 112.628 / 177.310 s | 29.280 / 54.836 / 57.143 s |
| Unique source occurrences per second through drain | 1.754 | 1.784 |
| Process CPU time | 2.313 s | 1.500 s |
| Sampled peak RSS | 62,398,464 B | 62,009,344 B |
| Final SQLite file size | 266,240 B | 290,816 B |

Routine work now had access to the saturated Session during production. Giving that time to routine work increased urgent P99 by 11.771 s. The five-second ageing threshold changes admission order at a free slot; it imposes no deadline on an occupied Session. The 1.1-second simulated host service time dominates total throughput. Each implementation ran once on a shared machine; small CPU, RSS and throughput differences cannot establish a general performance gain. A roughly three-minute run does not measure multi-day memory drift.

This design-stage comparison uses the run after the hot-key index change. The release-build repeat and the subsequent cross-Session and HTTP experiments are reported in [the system evaluation](V0.6-RELIABILITY.md). Every runtime source file matched its recorded pre-run SHA-256 digest at the post-run audit. The earlier candidate run is retained separately in the evidence archive.
