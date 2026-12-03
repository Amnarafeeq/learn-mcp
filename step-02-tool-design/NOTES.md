https://learn-mcp-step-02.stockroom-api.workers.dev/mcp

Notes MCP server: A stateless Cloudflare Workers KV-based toolset for managing customer sales notes. Stores notes in Workers KV namespace "NOTES" with eventual consistency (up to 1 minute propagation delay).

Tools:
- list_notes: Lists notes with cursor-based pagination (limit 1-100, default 20). Returns note summaries with IDs.
- get_note: Retrieves a single note by UUID. Returns clear "not found" errors for missing notes.
- create_note: Creates a new note with title (1-200 chars) and content (1-5000 chars). Validates input via Zod schemas.
- delete_note: Deletes a note by UUID. Returns clear errors for missing notes or KV failures.

Commands:
- Local test: npm test
- Typecheck: npm run typecheck
- Deploy: npm run deploy

Integration tests passed in Claude Desktop and ChatGPT custom MCP server.