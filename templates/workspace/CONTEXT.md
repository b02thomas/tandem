# Routing context

- Chat and voice go to `Agents/main`.
- New mail is routed to `Workflows/inbox-triage`.
- The daily brief runs at 07:00; heartbeat checks run hourly.
- Dreaming runs at 02:00 and when `Memory/buffer.md` reaches its configured limit.
