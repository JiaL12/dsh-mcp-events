# Draft RFC: scoped MCP extension calls and native receipt navigation

Status: local discussion draft. The method names below are proposals, not supported host interfaces. Desktop 0.2.2-rc.5 owns a managed stdio/HTTP transport and opens native Sessions. Later host sources expose OAuth authorization, cancellation and sign-out. Neither host API reviewed provides an extension with a revocable, authenticated Events request channel. See [host/SDK source comparison](OAUTH.md).

## 1. Borrow a managed connection

A host-side plugin requests a lease for one saved server, a named extension and a declared method allowlist. The caller identity comes from the host plugin context. The host checks operator approval before attaching to an existing client. Starting a currently disabled server requires an explicit operator action. The response exposes negotiated capabilities, a server configuration generation and a release operation. It contains no raw client, command, environment, headers, token or cookie.

Two approved plugins borrowing the same stdio server should observe a single managed process. Each owns only its requests. Releasing the last plugin lease must respect other native consumers. Disabling the plugin, switching profiles, editing the server destination or revoking its grant invalidates affected leases. Reconnection must not silently bind an old cursor to a new principal or endpoint.

## 2. Typed extension requests and correlated notifications

The lease exposes a unary request and a streaming request, limited to approved method/schema pairs. The host assigns JSON-RPC request IDs and routes notifications by the negotiated request/subscription identity. Streams accept cancellation signals and expose terminal protocol errors separately from disconnects. Apply limits to frame size, pending requests and per-consumer buffers. An overflow must be visible to the caller so it can close and resume from its last committed cursor.

For example, two subscriptions may each request `events/stream` for the same event with different arguments. Closing one must leave the other active. A catalog invalidation may refresh the catalog but cannot be delivered as a business event. The plugin continues to control persistence, deduplication, projection and Session wake authority.

## 3. Host-managed OAuth

Use the lease's server identity, protected resource, principal and approved scopes to perform requests inside the host. The host owns browser consent, token storage, refresh serialization, grant generation and local sign-out. Report `authorization-required` and `grant-revoked` to the plugin; user approval runs through native UI only. Distinguish local logout from a confirmed revocation at the issuer. The plugin freezes new handoffs pending reauthorization, while continuing to observe work already given to the Agent.

Two concurrent subscriptions refreshing a rotating grant should cause at most one refresh for that grant generation. Logging out during refresh must prevent a late response from resurrecting the grant. Reauthorizing a different account must require a new binding. Denied scopes, unreachable issuers and cancelled user consent need distinguishable outcomes with no secret material in diagnostics.

## 4. Navigate to a message

Extend the native Session-open operation with an optional message ID, and optionally a turn hint. Resolve the message inside the specified Session, applying normal workspace, archive and inherited-history visibility rules. The message ID is authoritative; timestamps and turn numbers are display hints. Return whether the exact message was selected, the Session alone was opened, the message was absent or access was denied. Never create a Session to satisfy a navigation request.

For a merged task, opening a member should select the batch leader's actual delivered message. Opening a cold valid Session should scroll after the transcript is available. A deleted or wrong-Session ID must never navigate to a different conversation.

## Compatibility and acceptance

Advertise these facilities independently so clients can feature-detect them. On older hosts retain separate operator-approved connections and Session-level navigation. The lease and OAuth changes need end-to-end tests for shared stdio, correlated cancellation, grant revocation during an in-flight request and plugin unload. Navigation can ship independently and needs a native UI test with a long, previously unloaded transcript. No upstream change is necessary to install the current plugin.

