import { describe, it, expect } from "vitest";
import { SELF } from "cloudflare:test";

describe("statelessness and concurrency", () => {
  it("should handle 20 concurrent MCP create_note + list_notes requests", async () => {
    const titles = Array.from({ length: 20 }, (_, i) => `Note_${i + 1}`);

    // Create 20 notes concurrently
    const createResponses = await Promise.all(
      titles.map(async (title) => {
        const response = await SELF.fetch("http://localhost/mcp", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Host": "localhost",
            "Accept": "application/json, text/event-stream",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: title,
            method: "tools/call",
            params: {
              name: "create_note",
              arguments: { title, content: `Content for ${title}` },
            },
          }),
        });

        const text = await response.text();
        const dataLine = text.split("\n").find((line: string) => line.startsWith("data: "));
        const result = dataLine ? JSON.parse(dataLine.slice(6)) : {};
        const structuredContent = result.result?.structuredContent || {};
        const content = result.result?.content || result.content;
        return {
          requestedTitle: title,
          text: content?.[0]?.text || "ERROR: no content",
          structuredContent,
        };
      })
    );

    // Verify each creation response contains its own title
    createResponses.forEach((res, index) => {
      expect(res.requestedTitle).toBe(titles[index]);
      expect(res.structuredContent.id).toBeDefined();
      expect(res.text).toContain(titles[index]);
    });

    // List all notes and verify they're all present
    const listResponse = await SELF.fetch("http://localhost/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Host": "localhost",
        "Accept": "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "list_all",
        method: "tools/call",
        params: {
          name: "list_notes",
          arguments: { limit: 100 },
        },
      }),
    });

    const listText = await listResponse.text();
    const listDataLine = listText.split("\n").find((line: string) => line.startsWith("data: "));
    const listResult = listDataLine ? JSON.parse(listDataLine.slice(6)) : {};
    const listContent = listResult.result?.content || listResult.content;
    const structuredContent = listResult.result?.structuredContent || {};
    const parsedNotes = structuredContent.notes || [];

    titles.forEach((title) => {
      expect(parsedNotes.some((n: any) => n.title === title)).toBe(true);
    });
  });
});
