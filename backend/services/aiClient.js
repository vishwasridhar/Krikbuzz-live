// Minimal client for any OpenAI-compatible chat completions API.
// Settings are read on every call, and the key never leaves the server.
const getAiConfig = () => {
  const apiKey = process.env.AI_API_KEY?.trim();
  const baseUrl = process.env.AI_BASE_URL?.trim().replace(/\/+$/, "");
  const model = process.env.AI_MODEL?.trim();
  return apiKey && baseUrl && model ? { apiKey, baseUrl, model } : null;
};

const isAiEnabled = () => getAiConfig() !== null;

const readTimeout = () => {
  const value = Number(process.env.AI_TIMEOUT_MS);
  return Number.isInteger(value) && value > 0 ? value : 4000;
};

// Resolves to the reply text. Rejects on a timeout, HTTP error or empty reply.
const complete = async ({ system, user, timeoutMs = readTimeout() }) => {
  const config = getAiConfig();
  if (!config) throw new Error("AI is not configured");

  const response = await fetch(`${config.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model,
      temperature: 0.4,
      max_tokens: 600, // Some models spend part of this on reasoning.
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  // Only the status is reported: error bodies can echo request details.
  if (!response.ok) throw new Error(`AI provider returned ${response.status}`);

  const text = (await response.json())?.choices?.[0]?.message?.content;
  if (typeof text !== "string" || !text.trim()) {
    throw new Error("AI provider returned no text");
  }
  return text.trim();
};

// Rejects replies that contain a number which is not in the source facts.
const usesOnlyKnownNumbers = (text, facts) => {
  const numbers = (value) => value.match(/\d+(?:\.\d+)?/g) || [];
  const known = new Set(numbers(JSON.stringify(facts)).map(Number));
  return numbers(text).every((n) => known.has(Number(n)));
};

module.exports = { isAiEnabled, complete, usesOnlyKnownNumbers };
