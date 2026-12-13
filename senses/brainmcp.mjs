import { BLOCK, checkMcpCall } from './safety.mjs';
import { HttpError } from './server.mjs';

const fail = (status, message) => new HttpError(status, status === 400 ? 'bad_request' : 'forbidden', message);

function contentOf(result) {
  if (result && Array.isArray(result.content)) return { content: result.content };
  if (typeof result === 'string') return { content: [{ type: 'text', text: result }] };
  return { content: [{ type: 'text', text: JSON.stringify(result ?? null) }] };
}

/** Brain-only MCP proxy. Connection config and resolved secrets stay inside Senses. */
export function brainMcpRoutes({ mcp }) {
  return {
    'GET /brain/mcp/tools': async () => {
      await mcp.ready();
      const tools = [];
      for (const connection of mcp.status()) {
        if (!connection.enabled || connection.state !== 'connected') continue;
        for (const tool of await mcp.tools(connection.name)) {
          tools.push({
            server: connection.name,
            name: tool.name,
            description: tool.description,
            inputSchema: tool.schema,
            annotations: tool.annotations,
          });
        }
      }
      return { tools };
    },
    'POST /brain/mcp/call': async (_req, { body }) => {
      if (!body || typeof body !== 'object' || Array.isArray(body)
        || typeof body.server !== 'string' || typeof body.name !== 'string'
        || !body.arguments || typeof body.arguments !== 'object' || Array.isArray(body.arguments)
        || (body.approved !== undefined && typeof body.approved !== 'boolean')) {
        throw fail(400, 'Expected server, name, arguments object, and optional approved boolean');
      }
      const tool = await mcp.tool(body.server, body.name);
      const safety = checkMcpCall({ name: body.name, annotations: tool.annotations });
      if (safety.level === BLOCK) throw fail(403, 'MCP call blocked by safety policy');
      if (safety.level !== 'safe' && body.approved !== true) throw fail(403, 'MCP call requires per-run approval');
      return contentOf(await tool.execute(body.arguments));
    },
  };
}
