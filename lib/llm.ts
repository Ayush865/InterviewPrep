/**
 * lib/llm.ts
 *
 * Text generation through Google Gemini's OpenAI-compatible API.
 * Uses GOOGLE_GENERATIVE_AI_API_KEY.
 */

const GEMINI_URL =
  "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";

// A "latest" alias on purpose: pinned models get shut down, which took every
// AI feature offline in August 2026.
const MODEL = "gemini-flash-lite-latest";

export interface ChatMessage {
  role: "system" | "user";
  content: string;
}

/**
 * Run a prompt and return the reply with any markdown code fence removed,
 * so callers that asked for JSON can parse it directly.
 */
export async function generateText(
  messages: ChatMessage[],
  options: { temperature: number; maxTokens: number }
): Promise<string> {
  const response = await fetch(GEMINI_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.GOOGLE_GENERATIVE_AI_API_KEY}`,
    },
    body: JSON.stringify({
      model: MODEL,
      messages,
      temperature: options.temperature,
      max_tokens: options.maxTokens,
    }),
    signal: AbortSignal.timeout(45_000),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Gemini API error ${response.status}: ${body.slice(0, 300)}`);
  }

  const data = await response.json();
  const content: string | undefined = data.choices?.[0]?.message?.content;
  if (!content) throw new Error("Gemini returned an empty reply");

  return content
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/, "")
    .trim();
}
