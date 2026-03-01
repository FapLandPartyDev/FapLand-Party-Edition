# Connect an AI client

MCP stands for Model Context Protocol. It lets an AI client ask Fapland to read information or perform an action. You choose the client and model. Fapland supplies the tools.

Choose **Streamable HTTP** if the client asks for a server URL. Choose **stdio** if it asks for a command and arguments. Both options need Fapland running. You only need one connection per client.

**Local MCP has no authentication. Connected clients can read private data, change files, and control devices.** Use trusted clients only. Disconnect hardware before experiments. Use isolated demo library. Prompts cannot enforce permissions.

## Streamable HTTP
1. Keep desktop app running. Open **Settings › Security & Privacy › MCP App Control**. Look for **Server running**. Default port `32123`.
2. **Copy connection URL**. In local client add Streamable HTTP server. Default `http://127.0.0.1:32123/mcp`. Select no authentication.
3. Refresh tools. Allow only resource reading for first test. Ask below. Expect playlist schema. No library access needed.

![MCP App Control showing running server and Copy connection URL](images/mcp.png)

> Read fland://schemas/playlist via fland_read_resource. List board modes and save modes. Call no other tools.

Look for board modes linear, graph and endless. Save modes are none, checkpoint and everywhere. These come from the playlist schema, which describes the allowed fields and values. Seeing them confirms the client can reach Fapland without needing to list your personal playlists.

## Stdio-only clients
Use Node.js 22.12+. Packaged bridge lives under `resources/mcp/`. Source checkout uses `scripts/mcp-stdio.mjs`. Replace example with absolute bridge path on client machine.

```json
{
  "mcpServers": {
    "fapland": {
      "command": "node",
      "args": ["/example/resources/mcp/mcp-stdio.mjs"],
      "env": { "FLAND_MCP_URL": "http://127.0.0.1:32123/mcp" }
    }
  }
}
```

Bridge forwards calls to running app. Source checkout also supports `npm run mcp:stdio`.

![The local Node bridge connects a stdio client to Fapland over HTTP on port 32123.](images/ai-1.svg)

## Cloud clients and failures
- Cloud ChatGPT cannot reach desktop loopback directly. Use supported private connection with access controls. Never expose unauthenticated endpoint publicly. Check client policy before sending library data or images.
- Port taken? Choose unused local port. **Apply port / Retry**. Update client URL. Give each profile separate port.
- Tools missing? Check transport, `/mcp` suffix, running profile and client tool discovery. Restart connection after changes.
- Done? **Disable MCP**. Check **Server stopped**. Remove client connection.

![A local client uses port 32123 and /mcp. A remote client cannot reach that loopback address.](images/connection.svg)

Try [building Summit](ai-playlist.md), [editing a map](ai-map.md) or [inspecting clips](ai-media.md).
