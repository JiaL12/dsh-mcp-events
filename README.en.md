# Event subscriptions for DSH

Let a new event start work in DeepSeek Harness. When someone opens a GitHub issue, for example, an Agent can read it in a Session you choose and write a diagnosis in your workspace.

Start by recording events. Once you see which ones need attention, give the subscription a Session and a task.

## What you can connect

- **GitHub issues.** Connect a repository through Hookdeck and let an Agent with issue read access summarize reproduction steps.
- **Incoming mail.** Receive Resend events through Hookdeck, filter by recipient, and record the message ID and sender.
- **Monitoring and experiments.** Have your monitoring service or experiment runner publish alerts or completion events through an MCP Events server. See which machine raised an alert or which run finished.

## Configure a subscription in chat

Connect your event service in the plugin first. Then ask DSH to list your connections and active subscriptions, discover the events on a service, or prepare a draft. For example, ask it to record completions for project linear-fit and keep the run and metrics.samples fields.

Open **Event subscriptions → Conversation draft → Review draft**. Review the prefilled source, event, parameters and fields. **Save subscription** starts delivery. Each conversation keeps its latest unsaved proposal for 15 minutes or until the plugin reloads. Enable Agent wakes, edit existing subscriptions and resume them in settings.

## Receive your first event

You need a service that supports **MCP Events**. It supplies the catalog of available events. For GitHub, connect your repository to Hookdeck Bridge and use the Bridge’s MCP endpoint. Keep DSH running to receive events.

1. **Connect the source.** In the plugin details, open **Included components → dsh-mcp-events**. The connection form opens on first use. Enter the endpoint and, if required, the name of its DSH credential. Choose **Save and configure first subscription**.
2. **Choose an event.** Select an event advertised by the service and enter the repository, address or project to follow. Keep **Recorded only** and choose **Save subscription**. You can record events before configuring a model.
3. **Check what arrived.** Once the subscription is ready, produce a new matching event at the source. Choose **History** on the subscription row and expand the latest entry to see the fields that were kept.

## Give the Agent a task

Choose **Edit** on the subscription row, select **Wake the Agent**, choose a Session and enter an **Authorized task**. For example, ask it to read the issue and write reproduction steps to issue-report.md. Give the Session an issue-reading tool. To save a report, both the subscription and the Session need workspace write access. If the subscription is running, pause it when prompted, save the changes, then choose **Resume**.

When the next matching event arrives, open **History** to check delivery and task status or follow the receipt to the native Session. If you configured file verification, its result appears alongside the task outcome.

[Install or uninstall](docs/INSTALL.md) · [Setup guides for four scenarios](docs/GUIDE.md) · [中文](README.md)
