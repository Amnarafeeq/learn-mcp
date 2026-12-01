import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

/**
 * Factory function that creates a fresh MCP server for each request.
 * This ensures the server is stateless - no request data is kept in module scope.
 * The handler calls this factory on every incoming request.
 */
export function createMcpServer(): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-01",
    version: "0.0.1",
  });

  // Tool: greet
  // Returns a friendly greeting containing the supplied name.
  server.registerTool(
    "greet",
    {
      title: "Greet",
      description: "Returns a friendly greeting for the given name.",
      inputSchema: {
        name: z.string().trim().min(1).describe("The name to greet"),
      },
    },
    async ({ name }) => {
      return {
        content: [{ type: "text", text: `Hello, ${name}!` }],
      };
    }
  );

  // Tool: get_time
  // Returns the current date and time in the requested timezone (defaults to UTC).
  // Accepts valid IANA timezone identifiers like "Asia/Karachi", "Asia/Tokyo", "Europe/London".
  // Handles invalid timezone values gracefully.
  server.registerTool(
    "get_time",
    {
      title: "Get Current Time",
      description: "Returns the current date and time in the specified timezone (defaults to UTC).",
      inputSchema: {
        timezone: z
          .string()
          .optional()
          .describe(
            "IANA timezone identifier (e.g., 'Asia/Karachi', 'America/New_York'). Defaults to 'UTC'."
          ),
      },
    },
    async ({ timezone }) => {
      const tz = timezone ?? "UTC";
      let timeString: string;
      let usedTimezone: string;

      try {
        // Use Intl.DateTimeFormat to get the time in the requested timezone.
        // This validates the timezone implicitly - invalid IANA zones throw RangeError.
        const formatter = new Intl.DateTimeFormat("en-US", {
          timeZone: tz,
          dateStyle: "full",
          timeStyle: "long",
        });
        timeString = formatter.format(new Date());
        usedTimezone = tz;
      } catch {
        // Invalid timezone - fall back to UTC and report the error gracefully.
        const formatter = new Intl.DateTimeFormat("en-US", {
          timeZone: "UTC",
          dateStyle: "full",
          timeStyle: "long",
        });
        timeString = formatter.format(new Date());
        usedTimezone = "UTC (fallback — invalid timezone provided)";
      }

      return {
        content: [
          {
            type: "text",
            text: `Current time in ${usedTimezone}: ${timeString}`,
          },
        ],
      };
    }
  );

  return server;
}

// Create the MCP handler once at module scope.
// The factory is invoked per request by the handler, ensuring statelessness.
const mcpHandler = createMcpHandler(() => createMcpServer(), {
  route: "/mcp",
});

/**
 * Export the handler for Cloudflare Workers.
 * The /mcp endpoint will be served at the Worker's URL + /mcp
 */
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // Handle MCP endpoint
    if (url.pathname === "/mcp" || url.pathname === "/mcp/") {
      return mcpHandler(request, env, ctx);
    }

    // Health check / root endpoint
    return new Response(
      JSON.stringify({
        name: "stockroom-mcp",
        version: "0.0.1",
        description: "Minimal remote MCP server on Cloudflare Workers",
        mcpEndpoint: "/mcp",
      }),
      {
        headers: { "Content-Type": "application/json" },
        status: 200,
      }
    );
  },
} satisfies ExportedHandler<Env>;