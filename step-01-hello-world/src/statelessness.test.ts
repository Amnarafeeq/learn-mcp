import { describe, it, expect } from "vitest";
import { SELF } from "cloudflare:test";

describe("statelessness and concurrency", () => {
  it("should handle 20 concurrent MCP greet tool requests with different names", async () => {
    const names = Array.from({ length: 20 }, (_, i) => `User_${i + 1}`);

    // Send 20 concurrent actual MCP tools/call requests through the Worker
    const responses = await Promise.all(
      names.map(async (name) => {
        const response = await SELF.fetch("http://localhost/mcp", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Host": "localhost",
            "Accept": "application/json, text/event-stream",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: name,
            method: "tools/call",
            params: {
              name: "greet",
              arguments: { name },
            },
          }),
        });

        const text = await response.text();
        // MCP responses come as Server-Sent Events: each line starting with "data: " holds a JSON chunk
        const dataLine = text.split("\n").find((line: string) => line.startsWith("data: "));
        const result = dataLine ? JSON.parse(dataLine.slice(6)) : {};

        // The MCP tools/call response format is { jsonrpc, id, result: { content: [...] } }
        const content = result.result?.content || result.content;
        return {
          requestedName: name,
          greeting: content?.[0]?.text || "ERROR: no content",
        };
      })
    );

    // Verify each response precisely matches its own request
    responses.forEach((res, index) => {
      expect(res.requestedName).toBe(names[index]);
      expect(res.greeting).toBe(`Hello, ${names[index]}!`);
    });
  });
});
