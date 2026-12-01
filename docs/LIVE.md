# GitHub / Hookdeck acceptance

Use a dedicated GitHub test repository and Hookdeck project. Configure Bridge 0.11.0 with the GitHub source and the `issues` event. For automatic webhook registration, scope a fine-grained GitHub token to this repository with Webhooks read/write. A human can open the Issue, or a separate GitHub identity with Issues write permission can create it. Hookdeck's project key and project signing secret belong to the bridge. DSH receives its MCP bearer only.

1. Install the bundle and the [example](example.patch.yml) in a dedicated profile. Set the exact repository, active Session, workspace and sandbox mode. Provision a repository-scoped Issue read tool if the task needs text from the actual Issue. An authenticated GitHub webhook delivery also contains its original title and body.
2. Confirm unauthenticated requests get HTTP 401. With the bearer, discover the event and initialize the cursor. Start the subscription before opening a new Issue. A fresh cursor starts at the current position.
3. Open one Issue with a distinctive test reference in the body. Capture the Issue number, GitHub delivery GUID and HTTP status. Compare SHA-256 of the GUID to the plugin receipt, check the allowed repository and number, and verify the read tool fetched the matching Issue.
4. Check the actual report for the reference from the body, the observed behavior and a discriminating test. Check native tool results and independent file output. A delivered queue row alone proves a durable handoff.
5. Cancel the local subscription after the test. The remote GitHub webhook and Hookdeck source have separate lifecycles.

[Hookdeck MCP Events Bridge](https://github.com/hookdeck/mcp-events-bridge) · [GitHub webhook deliveries](https://docs.github.com/en/rest/repos/webhooks#list-deliveries-for-a-repository-webhook)

