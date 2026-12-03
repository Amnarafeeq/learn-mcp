// Bad design example: vague tool name, loose schema, no description

// Bad design: "list" tool - too vague, no description, no schema, returns raw JSON without structuredContent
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

// Well-designed version for comparison (in index.ts)
// list_notes has:
// - clear name and description
// - tight input schema (limit: 1-100, cursor optional)
// - structured output with summary, notes, list_complete, cursor
// - readOnlyHint annotation
// - clear error handling with getErrorMessage