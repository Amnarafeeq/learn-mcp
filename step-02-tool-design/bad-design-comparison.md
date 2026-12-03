# Bad Design vs Good Design Comparison

This step compares a deliberately badly designed toolset against the well-designed version built in this step, demonstrating why good tool design matters for MCP server usability.

## Bad Design Example

```typescript
// bad-design-example.ts

// 1. Vague tool name: just called "list"
//    - No description tells the model when to use it
//    - No input schema constrains arguments
//    - Returns raw JSON as both text and structuredContent
//    - No annotations about side effects

export const bad_list_notes = async (env) => {
  // No description, no input schema, no annotations
  // Returns raw JSON without structuredContent
  const notes = await env.NOTES.list({ limit: 100 });
  return {
    content: [
      {
        type: "text",
        text: notes, // Raw JSON as text - bad for model
      },
    ],
    structuredContent: notes, // Raw JSON in structuredContent - model can't parse reliably
  };
};
```

## Good Design (the version in `src/index.ts`)

```typescript
// 1. Clear tool name: "list_notes"
//    - Description: "Lists notes with cursor-based pagination. Use cursor to get the next page of results."
//    - Input schema: `limit` (1-100, default 20), `cursor` (optional) described with Zod
//    - Returns structured content with `summary`, `notes`, `list_complete`, `cursor`
//    - Human-readable text: "Found N note(s)..." with note titles
//    - `readOnlyHint: true` annotation so hosts know it's safe to call automatically

server.registerTool(
  "list_notes",
  {
    title: "List Notes",
    description: "Lists notes with cursor-based pagination. Use cursor to get the next page of results.",
    inputSchema: {
      limit: z.number().int().min(1).max(100).default(20).describe("Maximum number of notes to return (1-100, default 20)"),
      cursor: z.string().optional().describe("Pagination cursor from previous list_notes response"),
    },
    annotations: {
      readOnlyHint: true,
    },
  },
  async ({ limit, cursor }) => { ... }
);
```

## Why Good Design Matters

### 1. Tool Name & Description (Prompt)
- **Bad:** The model has no guidance. It might try `list_notes`, `list`, `get_notes`, or guess wrong.
- **Good:** `list_notes` with a clear description tells the model exactly when to use it. The model reads descriptions as prompts — better descriptions = better tool selection.

### 2. Input Schema (Guardrails)
- **Bad:** No schema means any arguments go through, the model might send invalid values, and errors are unclear.
- **Good:** Zod schema with `.int().min(1).max(100)` validates the `limit` parameter at the protocol level. Invalid inputs fail early with clear errors.

### 3. Structured Output
- **Bad:** Raw JSON in both `text` and `structuredContent`. The model (and any UI) can't reliably parse it. The model might try to read it as structured data and fail.
- **Good:** `structuredContent` has a predictable shape (`summary`, `notes`, `list_complete`, `cursor`) and `text` has human-readable summary. The model can parse structuredContent programmatically, and users can read the text summary.

### 4. Annotations
- **Bad:** No hints about side effects. The host might call the tool automatically without confirming, or block it inappropriately.
- **Good:** `readOnlyHint: true` on `list_notes` tells Claude Desktop and ChatGPT this tool is safe to call without user confirmation. `destructiveHint: true` on `delete_note` prompts for confirmation before deleting.

### 5. Statelessness & KV Storage
- **Bad:** If notes were stored in the Worker's `memory` (plain JavaScript variables), each Worker copy would have its own isolated memory. Notes created on one copy wouldn't be visible on another. In production with multiple replicas, data would vanish between calls.
- **Good:** Notes live in **Workers KV**, a key-value store that every Worker copy can read. KV is eventually consistent (changes propagate in up to a minute), which is fine for notes. Business data moves to Neon Postgres in step 5.

## Key Takeaways

| Aspect | Bad Design | Good Design |
|--------|-----------|-------------|
| Tool name | Vague (`list`) | Clear (`list_notes`) |
| Description | None | Describes purpose and usage |
| Input schema | None | Zod-validated with limits |
| Output | Raw JSON | Structured + human-readable text |
| Annotations | None | `readOnlyHint`, `destructiveHint` |
| Storage | Worker memory (lost between copies) | Workers KV (shared across copies) |
| Error handling | Opaque throws | Clear, recoverable errors with `structuredContent` |

This comparison demonstrates that tool design isn't just aesthetic — it directly affects whether the model calls the right tool, with the right arguments, and handles responses correctly. Poor design leads to wrong calls, wasted tokens, confusing errors, and broken user experiences. Good design is the foundation for everything that follows: databases, UI, tasks, and billing.