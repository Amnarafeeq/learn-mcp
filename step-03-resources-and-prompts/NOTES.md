# Step 03 Notes: Resources and Prompts

**Live MCP endpoint:** https://learn-mcp-step-03.stockroom-api.workers.dev/mcp

All three MCP primitives in this step are implemented in `src/index.ts`. Notes live in the `NOTES` Workers KV namespace and are reachable as tools, as a resource, and through one prompt.

## 1. Tools, resources and prompts — who controls each

| Primitive | Who controls it | What it is | In this server |
|-----------|-----------------|------------|----------------|
| **Tools** | The **model** | Functions the model decides to call to act on data | `list_notes`, `get_note`, `create_note`, `delete_note` |
| **Resources** | The **app or user** (the model can suggest one, but the host decides to attach it) | Read-only data at a fixed URI | `note://{id}`, one resource per note |
| **Prompts** | The **user** | A named message template with arguments that a person picks to start a task | `summarize_notes` |

The point of the step is matching each feature to the right primitive: the model should drive actions (tools), the app should attach reference data (resources), and the user should choose ready-made tasks (prompts).

## 2. How `note://{id}` resources work

- **Template.** Registered with `new ResourceTemplate("note://{id}", { list })` and `server.registerResource("notes", notesTemplate, { description, mimeType: "application/json" }, read)`. `{id}` is an RFC 6570 variable that the client fills in with a note's UUID.
- **Listing.** The `list` callback calls `env.NOTES.list({})` and maps each KV key to `{ uri: \`note://${key.name}\`, name: key.name, mimeType: "application/json" }`. It returns `{ resources, nextCursor }`, where `nextCursor` is the KV list cursor so the client can page through a long list.
- **Reading.** The `read` callback receives `(uri, variables)` and pulls out `variables.id`. It reads the note from KV with `env.Notes.get(id, { type: "json" })`. If `null`, it throws `Note with ID ${id} not found`. Otherwise it returns `{ contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify({ id, ...note }) }] }`, so the resource text is the note's JSON (title, content, timestamps) plus its `id`.
- **Why a resource.** A rep can attach a specific note to the chat by its URI, and the data is read-only, so no tool call is needed to see it.

## 3. Resource-list-changed notifications

When a note is created or deleted, the set of `note://{id}` resources changes and connected clients need to know to list them again.

- **Advertised capability.** The server is constructed with `capabilities: { resources: { listChanged: true } }`, which tells clients this server emits resource-list-changed notifications.
- **When it fires.** After a successful `create_note` write, and after a successful `delete_note` delete, the tool calls `await server.server.sendResourceListChanged()` before returning its result.
- **Error handling.** The notification call wraps `await` in a `try/catch` block — if `sendResourceListChanged()` throws, the error is swallowed and the tool call continues normally. This ensures a failed notification never causes an otherwise successful `create_note` or `delete_note` operation to fail.
- **Effect.** A client that has `note://` resources attached re-lists them and sees the new or removed note without the user reconnecting.

## 4. Using the `summarize_notes` prompt

- **Registration.** `server.registerPrompt("summarize_notes", { title: "Summarize Notes", description, argsSchema }, callback)`.
- **Argument.** `tag` is optional: `z.string().trim().min(1).max(100).optional()`. It is used only to focus the summary; there is no required input.
- **Without a tag.** The prompt text is: *"Please summarize the available notes. Use the available notes tools (list_notes, get_note) and resources (note://{id}) to gather the notes, then write a concise summary of them."*
- **With a tag.** The same text, plus *"Focus the summary on notes matching the tag \"${tag}\"."* inserted before the gather-and-summarise sentence.
- **What it returns.** `{ messages: [{ role: "user", content: { type: "text", text } }] }`. A prompt returns messages for the model to follow; it does not call tools or read data itself.
- **Who runs it.** The user picks the prompt from the host's prompt list. The model cannot invoke a prompt on its own. The prompt then points the model at the existing tools and the `note://` resources to actually gather the notes.

## 5. Why reusable skills have largely replaced MCP prompts

Prompts are still in the MCP spec and not deprecated, but few servers ship them today. The reusable-procedure job has moved to **skills**, which are served over MCP and copied by the model only when it needs them. Key differences:

| | MCP prompts | Skills |
|---|---|---|
| **Who starts it** | The user picks it from a menu | The model loads it when a task needs it |
| **What it is** | A message template that returns text for the model to follow | Packaged instructions (plus optional files) that teach the model how to use the server's tools well |
| **When it is delivered** | Injected when the user picks it | Loaded on demand, after the metadata is listed first (progressive disclosure) |
| **Where it comes from** | Defined on the server | Served over MCP as `skill://` resources and read with `resources/read`, so skills reuse the same resource mechanism this step teaches and each company can get its own |
| **Governance** | None beyond the prompt itself | The client may ask the user to approve a skill before loading it, and can serve per-company skills only to that company (step 10) |
| **Versioning** | Tied to the server deploy | Kept next to the tools it describes and updated with them |

In short: a prompt is a user-chosen template, while a skill is model-loaded knowledge the server can version, scope per company and gate behind approval. That is why this bootcamp keeps prompts to this one small example and teaches skills as the modern way to ship reusable know-how in step 10.

## Testing

### MCP Inspector
- All four tools tested successfully.
- Resource template `note://{id}` detected and resource read tested successfully.
- `summarize_notes` prompt retrieved successfully.

### Claude.ai
- Custom connector connected.
- `list_notes` and `get_note` tested successfully.
- Note summary returned successfully.

### ChatGPT
- Custom connector connected.
- `list_notes` and `get_note` tested successfully.
- Note summary returned successfully.

Claude.ai and ChatGPT were tested for tool calls; resource reading and prompt retrieval were tested in MCP Inspector.
