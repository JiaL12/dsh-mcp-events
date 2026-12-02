# Generic subscriptions

Open **Plugins → dsh-mcp-events → Configure**. Add a connection with its MCP endpoint and optional bearer credential name. **Test connection** performs authenticated discovery on the saved endpoint and displays the result, supported transports, and local check time beside that endpoint. Expand **Used by subscriptions** to see which routes bind the connection.

Choose **Add subscription**, a saved connection, and an advertised event. The editor renders parameters from the input schema and accepts object JSON for advanced inputs. **Editable preset** appears for a matching advertised event. Review the suggested arguments, fields, conditions and task. Select a native Session to fill its workspace, or enter a Session ID and an absolute workspace explicitly. Each new or copied route starts in observe-only mode. Enabling Agent wakes requires an explicit task and compatible local sandbox.

| Preset | Upstream needed |
| --- | --- |
| GitHub Issues | A Hookdeck GitHub source with access to the selected repository and opened Issue events. |
| Incoming mail | A Hookdeck Resend source, a receiving domain, and provider credentials on the Bridge. |
| Server alerts | A server advertising the monitor.alert contract. The bundled CPU demo provides an example. |
| Experiment results | A server advertising research.experiment.completed. The bundled regression demo provides an example. |

Expand the field mapping, pick scalar fields, and add conditions. Paste a payload or an MCP occurrence, select the matching sample format, and preview the projected fields or rejection reason. Occurrence mode checks the event name, ID, timestamp and data. The preview uses the same projection code as delivery. History details show the actual retained projection, delivery ID, attempts, task outcome and artifact hash when available. History supports search, status filters and pagination. A partial search page can contain no matches and still offer Next. Original raw payloads are never retained for replaying a proposed mapping.

Pause a subscription and let its in-flight and pending work finish before changing task rules. If a finite wake budget has blocked queued work, a paused subscription permits an isolated increase to that finite budget. Edit the destination on the same paused subscription. Untouched queued events require explicit confirmation in the editor. An outstanding handoff must finish. Duplicate only to create a separate rule or change the upstream stream. A copy requires a fresh ID and separate wake authorization. An unknown handoff needs operator inspection of the original Session's delivery ID and external effects. The plugin cannot safely resubmit that task automatically.

## Compatibility and boundaries

SEP-3415 uses io.modelcontextprotocol/events and MCP 2026-07-28. The accepted proposal defines Poll, Push and webhook modes. The official TypeScript implementation exposes experimental APIs. Everything 2.4.0 provides a replayable clock-tick and a Push-only custom-event. Hookdeck handles upstream signatures, provider registration and routing. Pi supports both Poll and Push with a per-session outbox. DSH uses its own MCP connection and preauthorized Session, workspace and sandbox checks. The existing github.issues preset retains its repository/opened guard, including when choosing a custom projection.

The supported JSON Schema subset covers typed objects, nested properties, arrays with typed items, required keys, additionalProperties true/false, primitive enum/const, numeric bounds, string/array lengths and nullable types. format is descriptive. Unsupported validation keywords disable generic mapping for that descriptor. There is no remote reference resolution, arbitrary regex, expression evaluation or template interpolation. Paths use simple named object properties. Scalar fields can be mapped; an array may be a subscription argument but is not forwarded wholesale to the Agent. Conditions use exact equality or inclusive numeric bounds. The native editor and configuration support up to 12 conditions, all of which must match. Missing optional mapped fields are omitted. Unknown payload properties never expand the allowlist. Unsupported or mismatched payloads retain a rejection reason without storing the raw content. Old subscriptions without a projection retain their existing behavior.

Task verification, deduplication, backoff and the limits of the underlying Session sandbox still apply. Selected text may be adversarial. Use a dedicated Session whose tools enforce the intended scope. Filtering, sender fields and prompting cannot authenticate a sender or guarantee model behavior.

[SEP-3415](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/3415) · [Official TypeScript SDK implementation](https://github.com/modelcontextprotocol/typescript-sdk/pull/3209) · [Everything event types](https://github.com/modelcontextprotocol/servers/blob/main/src/everything/server/events.ts) · [Hookdeck](https://github.com/hookdeck/mcp-events-bridge) · [Pi](https://github.com/pratikgajjar/pi-mcp-events)


For the loopback CPU scenario, launch `node demo/experiment-server.mjs /path/to/new-result.json monitor`, connect to the printed port at /mcp and arm monitor.alert before producing the measurement. Run `node demo/monitor-cpu.mjs /path/to/new-result.json staging` in another process. The example filters on a measured 90 percent CPU threshold. For the regression scenario omit monitor and produce the result with `node demo/run-regression.mjs /path/to/new-result.json`. These small adapters expose one latest result file; use a durable upstream for a replayable production stream.
