import { describe, it, expect, beforeEach } from "vitest";
import { SELF, env } from "cloudflare:test";

/**
 * Call an MCP tool via tools/call using the correct JSON-RPC format:
 * { method: "tools/call", params: { name, arguments } }
 */
async function callTool(
  name: string,
  arguments_: Record<string, unknown> = {},
  id = Date.now().toString()
) {
  const response = await SELF.fetch("http://localhost/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Host": "localhost",
      "Accept": "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: {
        name,
        arguments: arguments_,
      },
    }),
  });
  const text = await response.text();
  const dataLine = text.split("\n").find((line) => line.startsWith("data: "));
  if (!dataLine) return { text, raw: text, content: [], structuredContent: {} };
  const parsed = JSON.parse(dataLine.slice(6));
  const result = parsed.result ?? parsed;
  return {
    text,
    raw: parsed,
    content: result.content || [],
    structuredContent: result.structuredContent || {},
  };
}

/** Parse a list_notes response into its structured notes array. */
function notesFrom(result: { structuredContent: Record<string, unknown> }): { id: string; title: string; content: string }[] {
  return ((result.structuredContent.notes as unknown[]) || []).map(
    (n: any) => ({ id: n.id, title: n.title, content: n.content })
  );
}

describe("error handling", () => {
  beforeEach(async () => {
    // Clear all notes before each test
    const cleared = await callTool("list_notes", { limit: 100 }, "clear_list");
    for (const note of notesFrom(cleared)) {
      await callTool("delete_note", { id: (note as { id: string }).id }, "clear_delete");
    }
  });

  // ---------- create_note ----------

  it("create_note valid creation returns id and all fields", async () => {
    const result = await callTool("create_note", {
      title: "Valid Note",
      content: "Valid content",
    });
    expect(result.content[0].text).toBe("Note created with title: Valid Note");
    expect(result.structuredContent).toMatchObject({
      id: expect.any(String),
      title: "Valid Note",
      content: "Valid content",
      created_at: expect.any(String),
      updated_at: expect.any(String),
    });
  });

  it("create_note empty title is rejected by input validation", async () => {
    const result = await callTool("create_note", { title: "", content: "content" });
    expect(result.content[0].text).toContain("Input validation error");
    expect(result.content[0].text).toContain("title");
  });

  it("create_note oversized title is rejected by input validation", async () => {
    const result = await callTool("create_note", {
      title: "A".repeat(201),
      content: "content",
    });
    expect(result.content[0].text).toContain("Input validation error");
    expect(result.content[0].text).toContain("200");
  });

  it("create_note oversized content is rejected by input validation", async () => {
    const result = await callTool("create_note", {
      title: "Valid Title",
      content: "A".repeat(5001),
    });
    expect(result.content[0].text).toContain("Input validation error");
    expect(result.content[0].text).toContain("5000");
  });

  it("create_note missing title argument is rejected by input validation", async () => {
    const result = await callTool("create_note", { content: "content" });
    expect(result.content[0].text).toContain("Input validation error");
    expect(result.content[0].text).toContain("title");
  });

  it("create_note KV put failure returns clear error", async () => {
    const originalPut = (env.NOTES as any).put;
    (env.NOTES as any).put = () => {
      throw new Error("Simulated KV put failure");
    };
    try {
      const result = await callTool("create_note", {
        title: "Test Note",
        content: "Test content",
      });
      expect(result.content[0].text).toMatch(/Error creating note:/);
      expect(result.structuredContent.error).toMatch(/Failed to create note:/);
    } finally {
      (env.NOTES as any).put = originalPut;
    }
  });

  // ---------- list_notes ----------

  it("list_notes returns multiple notes with IDs", async () => {
    const create1 = await callTool("create_note", {
      title: "First Note",
      content: "Content of first note",
    });
    const id1 = (create1.structuredContent.id as string) || "";

    const create2 = await callTool("create_note", {
      title: "Second Note",
      content: "Content of second note",
    });
    const id2 = (create2.structuredContent.id as string) || "";

    const listResult = await callTool("list_notes", { limit: 100 }, "list_multiple");
    const notes = notesFrom(listResult);

    expect(notes.length).toBeGreaterThanOrEqual(2);
    expect(notes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: id1, title: "First Note", content: "Content of first note" }),
        expect.objectContaining({ id: id2, title: "Second Note", content: "Content of second note" }),
      ])
    );

    // Verify text response includes UUIDs
    expect(listResult.text).toContain(id1);
    expect(listResult.text).toContain(id2);
  });

  it("list_notes pagination cursor returns next page", async () => {
    const create1 = await callTool("create_note", {
      title: "First Note",
      content: "Content of first note",
    });
    const id1 = (create1.structuredContent.id as string) || "";

    const create2 = await callTool("create_note", {
      title: "Second Note",
      content: "Content of second note",
    });
    const id2 = (create2.structuredContent.id as string) || "";

    // List first page
    const list1 = await callTool("list_notes", { limit: 1 }, "list_page1");
    const list1Notes = notesFrom(list1);
    const list1Cursor = list1.structuredContent.cursor as string | undefined;

    expect(list1Notes.length).toBe(1);
    // KV list ordering is not guaranteed; the first note could be either id1 or id2
    const firstPageId = list1Notes[0].id;
    expect([id1, id2]).toContain(firstPageId);
    expect(list1.text).toContain(firstPageId);

    // List second page - should contain the other note
    const list2 = await callTool(
      "list_notes",
      { limit: 1, cursor: list1Cursor },
      "list_page2"
    );
    const list2Notes = notesFrom(list2);

    expect(list2Notes.length).toBe(1);
    const secondPageId = list2Notes[0].id;
    // The second page should contain the note that wasn't on the first page
    expect([id1, id2]).toContain(secondPageId);
    expect(secondPageId).not.toBe(firstPageId);
    expect(list2.text).toContain(secondPageId);
  });

  it("list_notes KV list failure returns clear error", async () => {
    const originalList = (env.NOTES as any).list;
    (env.NOTES as any).list = () => {
      throw new Error("Simulated KV list failure");
    };
    try {
      const result = await callTool("list_notes", { limit: 100 }, "list_failure");
      expect(result.content[0].text).toContain("Error listing notes");
      expect(result.structuredContent.error).toContain("Failed to list notes");
    } finally {
      (env.NOTES as any).list = originalList;
    }
  });

  it("list_notes KV get failure returns clear error", async () => {
    // A note must exist so list() returns a key and get() is actually called
    await callTool("create_note", { title: "Get Fail Note", content: "content" });
    const originalGet = (env.NOTES as any).get;
    (env.NOTES as any).get = () => {
      throw new Error("Simulated KV get failure");
    };
    try {
      const result = await callTool("list_notes", { limit: 100 }, "list_get_failure");
      expect(result.content[0].text).toContain("Error fetching notes");
      expect(result.structuredContent.error).toContain("Failed to fetch notes");
    } finally {
      (env.NOTES as any).get = originalGet;
    }
  });

  // ---------- get_note ----------

  it("get_note valid retrieval returns complete note", async () => {
    const createResult = await callTool("create_note", {
      title: "Valid Note",
      content: "Valid content",
    });
    const createdNoteId = (createResult.structuredContent.id as string) || "";

    const result = await callTool("get_note", { id: createdNoteId }, "get_valid");

    // Text response should contain the ID and all four fields
    expect(result.content[0].text).toContain(createdNoteId);
    expect(result.content[0].text).toContain("title=");
    expect(result.content[0].text).toContain("Valid Note");
    expect(result.content[0].text).toContain("content=");
    expect(result.content[0].text).toContain("Valid content");
    expect(result.content[0].text).toContain("created_at=");
    expect(result.content[0].text).toContain("updated_at=");
    expect(result.content[0].text).toMatch(/created_at=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
    expect(result.content[0].text).toMatch(/updated_at=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);

    // StructuredContent should have all fields
    expect(result.structuredContent).toMatchObject({
      id: createdNoteId,
      title: "Valid Note",
      content: "Valid content",
      created_at: expect.any(String),
      updated_at: expect.any(String),
    });
  });

  it("get_note nonexistent note returns clear error", async () => {
    const result = await callTool("get_note", {
      id: "550e8400-e29b-41d4-a716-446655440000",
    });
    expect(result.content[0].text).toContain("not found");
    expect(result.structuredContent.error).toContain("not found");
    expect(result.content[0].text).toBe(
      "Note with ID 550e8400-e29b-41d4-a716-446655440000 not found"
    );
  });

  it("get_note invalid UUID format returns validation error", async () => {
    const result = await callTool("get_note", { id: "invalid-uuid-format" });
    expect(result.content[0].text).toContain("Input validation error");
    expect(result.content[0].text).toContain("Invalid UUID");
  });

  it("get_note KV get failure returns clear error", async () => {
    const originalGet = (env.NOTES as any).get;
    (env.NOTES as any).get = () => {
      throw new Error("Simulated KV get failure");
    };
    try {
      const result = await callTool("get_note", {
        id: "550e8400-e29b-41d4-a716-446655440001",
      });
      expect(result.content[0].text).toMatch(/Error retrieving note:/);
      expect(result.structuredContent.error).toMatch(/Failed to retrieve note:/);
    } finally {
      (env.NOTES as any).get = originalGet;
    }
  });

  // ---------- delete_note ----------

  it("delete_note valid deletion returns deleted flag", async () => {
    const createResult = await callTool("create_note", {
      title: "Delete Test",
      content: "Content for delete test",
    });
    const createdNoteId = (createResult.structuredContent.id as string) || "";

    // Delete the note
    const result = await callTool("delete_note", { id: createdNoteId }, "delete_valid");

    // Text response should be "Note deleted: <id>"
    expect(result.content[0].text).toBe(`Note deleted: ${createdNoteId}`);

    // StructuredContent should have deleted flag
    expect(result.structuredContent).toMatchObject({
      deleted: true,
      id: createdNoteId,
    });

    // Verify note is actually deleted by trying to get it
    const getResult = await callTool("get_note", { id: createdNoteId }, "get_after_delete");
    expect(getResult.content[0].text).toContain("not found");
  });

  it("delete_note nonexistent note returns clear error", async () => {
    const result = await callTool("delete_note", {
      id: "550e8400-e29b-41d4-a716-446655440000",
    });
    expect(result.content[0].text).toContain("not found");
    expect(result.structuredContent.error).toContain("not found");
    expect(result.content[0].text).toBe(
      "Note with ID 550e8400-e29b-41d4-a716-446655440000 not found"
    );
  });

  it("delete_note KV delete failure returns clear error", async () => {
    // First create a note to test delete failure
    const createResult = await callTool("create_note", {
      title: "Delete Test Note",
      content: "Content for delete test",
    });
    const createdNoteId = (createResult.structuredContent.id as string) || "";

    // Now simulate KV failure during delete operation
    const originalDelete = (env.NOTES as any).delete;
    (env.NOTES as any).delete = () => {
      throw new Error("Simulated KV delete failure");
    };
    try {
      const result = await callTool("delete_note", { id: createdNoteId }, "delete_failure");
      expect(result.content[0].text).toMatch(/Error deleting note:/);
      expect(result.structuredContent.error).toMatch(/Failed to delete note:/);
    } finally {
      (env.NOTES as any).delete = originalDelete;
    }
  });
});
