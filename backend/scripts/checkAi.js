// npm run check:ai — says whether the AI provider really answers.
require("dotenv").config({ quiet: true });
const ai = require("../services/aiClient");

(async () => {
  if (!ai.isAiEnabled()) {
    console.log("AI is OFF. Set AI_API_KEY, AI_BASE_URL and AI_MODEL in backend/.env");
    process.exitCode = 1;
    return;
  }
  try {
    const reply = await ai.complete({ system: "Reply in one sentence.", user: "What is LBW in cricket?", timeoutMs: 15000 });
    console.log("AI is working:", reply);
  } catch (error) {
    console.log("AI request failed:", error.message);
    console.log("401 = wrong key. 404 = wrong AI_BASE_URL or AI_MODEL. 429 = rate limit.");
    process.exitCode = 1;
  }
})();
