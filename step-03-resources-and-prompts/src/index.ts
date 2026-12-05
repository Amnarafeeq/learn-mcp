import { McpServer, ResourceTemplate } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

/**
 * Factory function that creates a fresh MCP server for each request.
 * This ensures the server is stateless - no request data is kept in module scope.
 * The handler calls this factory on every incoming request.
 * @param env The Cloudflare Workers env with bindings (e.g., NOTES KV namespace)
 * @returns A fresh McpServer instance registered with tools
 */
export function createMcpServer(env: Env): McpServer {
  const server = new McpServer(
    {
      name: "learn-mcp-step-02",
      version: "0.0.2",
    },
    {
      capabilities: {
        resources: {
          listChanged: true,
        },
      },
    }
  );

  // Helper to extract error messages from unknown error type
  const getErrorMessage = (error: unknown): string => {
    if (error instanceof Error) return error.message;
    if (typeof error === "string") return error;
    return String(error);
  };

  // Resource: notes as note://{id} templates
  const notesTemplate = new ResourceTemplate("note://{id}", {
    list: async () => {
      const listResult = await (env.NOTES as any).list({});
      const resources = listResult.keys.map((k: any) => ({
        uri: `note://${k.name}`,
        name: k.name,
        mimeType: "application/json",
      }));
      return {
        resources,
        nextCursor: listResult.cursor,
      };
    },
  });

  server.registerResource(
    "notes",
    notesTemplate,
    {
      description: "A note with a title and content",
      mimeType: "application/json",
    },
    async (uri, variables) => {
      const noteId = variables.id;
      let note: any;
      try {
        note = await (env.NOTES as any).get(noteId, { type: "json" });
      } catch (error) {
        throw new Error("Error retrieving note: " + getErrorMessage(error));
      }

      if (note === null) {
        throw new Error(`Note with ID ${noteId} not found`);
      }

      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify({ id: noteId, ...note }),
          },
        ],
      };
    }
  );

  // Prompt: summarize_notes
  // Summarizes the notes (optionally filtered by a tag) for the model.
  // Prompts are user-controlled: the host (client) decides when to show them.
  server.registerPrompt(
    "summarize_notes",
    {
      title: "Summarize Notes",
      description: "Summarizes notes into a short summary. Use this prompt to ask for a summary of the notes, optionally focused on a given tag.",
      argsSchema: {
        tag: z.string().trim().min(1).max(100).optional().describe("Optional tag to focus the summary on matching notes"),
      },
    },
    ({ tag }) => ({
      messages: [
        {
          role: "user" as const,
          content: {
            type: "text" as const,
            text:
              "Please summarize the available notes. " +
              (tag ? `Focus the summary on notes matching the tag "${tag}". ` : "") +
              "Use the available notes tools (list_notes, get_note) and resources (note://{id}) to gather the notes, then write a concise summary of them.",
          },
        },
      ],
    })
  );

  // Tool: list_notes
  // Lists notes with cursor-based pagination. Returns a limited number of notes at a time.
  // Supports pagination via cursor parameter for retrieving additional pages.
  server.registerTool(
    "list_notes",
    {
      title: "List Notes",
      description: "Lists notes with cursor-based pagination. Use cursor to get the next page of results.",
      inputSchema: {
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .default(20)
          .describe("Maximum number of notes to return (1-100, default 20)"),
        cursor: z
          .string()
          .optional()
          .describe("Pagination cursor from previous list_notes response"),
      },
      annotations: {
        readOnlyHint: true,
      },
    },
    async ({ limit, cursor }) => {
      // List keys with cursor-based pagination
      let listResult;
      try {
        listResult = await (env.NOTES as any).list({
          limit,
          cursor,
        });
      } catch (error) {
        return {
          content: [
            {
              type: "text",
              text: "Error listing notes: " + getErrorMessage(error),
            },
          ],
          structuredContent: {
            error: "Failed to list notes: " + getErrorMessage(error),
          },
        };
      }

      // Fetch values for all keys in parallel - fail fast if any individual get() fails
      // Pair each key with its value so we can include the UUID in the returned note
      const keyValuePairs = listResult.keys.map((k: any) => k.name);
      let notesWithIds;
      try {
        notesWithIds = await Promise.all(
          keyValuePairs.map(async (key: string) => {
            const note = await (env.NOTES as any).get(key, { type: "json" });
            if (note !== null) {
              return { id: key, ...note };
            }
            return null;
          })
        );
      } catch (error) {
        return {
          content: [
            {
              type: "text",
              text: "Error fetching notes: " + getErrorMessage(error),
            },
          ],
          structuredContent: {
            error: "Failed to fetch notes: " + getErrorMessage(error),
          },
        };
      }

      const validNotes = notesWithIds.filter((n: any) => n !== null);

      const noteLines = validNotes.map(note => `- ${note.title} (ID: ${note.id})`).join("\n");
      const text = `Found ${validNotes.length} note(s)${listResult.list_complete ? "" : " more available"}${noteLines ? `\n\nNotes:\n${noteLines}` : ""}`;

      return {
        content: [
          {
            type: "text",
            text: text,
          },
        ],
        structuredContent: {
          summary: `Found ${validNotes.length} note(s)${listResult.list_complete ? "" : " more available"}`,
          notes: validNotes,
          list_complete: listResult.list_complete,
          cursor: listResult.cursor,
        },
      };
    }
  );

  // Tool: get_note
  // Retrieves a single note by its ID. Returns a clear error if the note doesn't exist.
  server.registerTool(
    "get_note",
    {
      title: "Get Note",
      description: "Retrieves a single note by its ID.",
      inputSchema: {
        id: z.string().uuid().describe("The UUID of the note to retrieve"),
      },
      annotations: {
        readOnlyHint: true,
      },
    },
    async ({ id }) => {
      // Get note from KV
      let note;
      try {
        note = await (env.NOTES as any).get(id, { type: "json" });
      } catch (error) {
        return {
          content: [
            {
              type: "text",
              text: "Error retrieving note: " + getErrorMessage(error),
            },
          ],
          structuredContent: {
            error: "Failed to retrieve note: " + getErrorMessage(error),
          },
        };
      }

      if (note === null) {
        return {
          content: [
            {
              type: "text",
              text: `Note with ID ${id} not found`,
            },
          ],
          structuredContent: {
            error: `Note with ID ${id} not found`,
          },
        };
      }

      const result = { id, ...note };
      return {
        content: [
          {
            type: "text",
            text: `Note retrieved: ${id} — title="${note.title}", content="${note.content}", created_at=${note.created_at}, updated_at=${note.updated_at}`,
          },
        ],
        structuredContent: result,
      };
    }
  );

  // Tool: create_note
  // Creates a new note with a title and content. Returns the created note with its ID and timestamps.
  server.registerTool(
    "create_note",
    {
      title: "Create Note",
      description: "Creates a new note with a title and content.",
      inputSchema: {
        title: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .describe("Note title (1-200 characters)"),
        content: z
          .string()
          .trim()
          .min(1)
          .max(5000)
          .describe("Note content (1-5000 characters)"),
      },
    },
    async ({ title, content }) => {
      // Create note
      const id = crypto.randomUUID();
      const now = new Date().toISOString();

      const note = {
        title,
        content,
        created_at: now,
        updated_at: now,
      };

      try {
        await (env.NOTES as any).put(id, JSON.stringify(note));
      } catch (error) {
        return {
          content: [
            {
              type: "text",
              text: "Error creating note: " + getErrorMessage(error),
            },
          ],
          structuredContent: {
            error: "Failed to create note: " + getErrorMessage(error),
          },
        };
      }

      const result = { id, ...note };

      // The note list (note://{id}) changed, so tell clients to re-list resources.
      // Fire-and-forget: a failed notification must not fail the tool call.
      try {
        await server.server.sendResourceListChanged();
      } catch (error) {
        // Swallow notification errors - the note was created; the tool call must not fail
      }

      return {
        content: [
          {
            type: "text",
            text: `Note created with title: ${title}`,
          },
        ],
        structuredContent: result,
      };
    }
  );

  // Tool: delete_note
  // Deletes a note by its ID. This is a destructive operation.
  server.registerTool(
    "delete_note",
    {
      title: "Delete Note",
      description: "Deletes a note by its ID. This action cannot be undone.",
      inputSchema: {
        id: z.string().uuid().describe("The UUID of the note to delete"),
      },
      annotations: {
        destructiveHint: true,
      },
    },
    async ({ id }) => {
      // Check if note exists first
      let existing;
      try {
        existing = await (env.NOTES as any).get(id, { type: "json" });
      } catch (error) {
        return {
          content: [
            {
              type: "text",
              text: "Error checking note: " + getErrorMessage(error),
            },
          ],
          structuredContent: {
            error: "Failed to check note: " + getErrorMessage(error),
          },
        };
      }

      if (existing === null) {
        return {
          content: [
            {
              type: "text",
              text: `Note with ID ${id} not found`,
            },
          ],
          structuredContent: {
            error: `Note with ID ${id} not found`,
          },
        };
      }

      try {
        await (env.NOTES as any).delete(id);
      } catch (error) {
        return {
          content: [
            {
              type: "text",
              text: "Error deleting note: " + getErrorMessage(error),
            },
          ],
          structuredContent: {
            error: "Failed to delete note: " + getErrorMessage(error),
          },
        };
      }

      const result = { deleted: true, id };

      // The note list (note://{id}) changed, so tell clients to re-list resources.
      // Fire-and-forget: a failed notification must not fail the tool call.
      try {
        await server.server.sendResourceListChanged();
      } catch (error) {
        // Swallow notification errors - the note was deleted; the tool call must not fail
      }

      return {
        content: [
          {
            type: "text",
            text: `Note deleted: ${id}`,
          },
        ],
        structuredContent: result,
      };
    }
  );

  return server;
}

/**
 * Export the handler for Cloudflare Workers.
 * The /mcp endpoint will be served at the Worker's URL + /mcp
 */
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // Create a fresh MCP handler for each request with the actual env
    const mcpHandler = createMcpHandler(
      () => createMcpServer(env),
      {
        route: "/mcp",
      }
    );

    // Handle MCP endpoint
    if (url.pathname === "/mcp" || url.pathname === "/mcp/") {
      return mcpHandler(request, env, ctx);
    }

    // Health check / root endpoint
    return new Response(
      JSON.stringify({
        name: "stockroom-mcp",
        version: "0.0.2",
        description: "Notes MCP server on Cloudflare Workers",
        mcpEndpoint: "/mcp",
      }),
      {
        headers: { "Content-Type": "application/json" },
        status: 200,
      }
    );
  },
} satisfies ExportedHandler<Env>;
