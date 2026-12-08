// api/brief.js - Vercel serverless function (Gemini version, auto model discovery)
// Reads GEMINI_API_KEY from Vercel environment variables.

const API = "https://generativelanguage.googleapis.com/v1beta";
const FALLBACK_MODELS = ["gemini-flash-latest", "gemini-2.5-flash", "gemini-2.0-flash"];

const SYSTEM_PROMPT = `You turn a vague client request into a clear project brief.

Rules:
- Only list as "confirmed" what the client explicitly said. Never invent requirements.
- "missing" are important details the client did not state. For each, explain briefly why it matters.
- "questions" are specific, polite questions to ask the client to fill the gaps.
- Keep every item short and concrete.

Respond with ONLY a JSON object, no markdown, no extra text, in exactly this shape:
{
  "summary": "one or two sentence summary of what the client wants",
  "confirmed_requirements": ["..."],
  "missing_details": [{"detail": "...", "why_it_matters": "..."}],
  "questions": ["..."]
}`;

function cleanJson(text) {
  return String(text || "")
    .replace(/```json/gi, "")
    .replace(/```/g, "")
    .trim();
}

function toArray(v) {
  return Array.isArray(v) ? v : [];
}

function validate(data) {
  const out = {
    summary: typeof data.summary === "string" ? data.summary : "",
    confirmed_requirements: toArray(data.confirmed_requirements).map(String),
    missing_details: toArray(data.missing_details).map((m) =>
      typeof m === "string"
        ? { detail: m, why_it_matters: "" }
        : {
            detail: String(m.detail || ""),
            why_it_matters: String(m.why_it_matters || ""),
          }
    ),
    questions: toArray(data.questions).map(String),
  };
  if (!out.summary && !out.questions.length) {
    throw new Error("AI returned an empty brief");
  }
  return out;
}

// Ask Google which models this key can actually use, so we never rely on stale names.
async function discoverModels(key) {
  try {
    const resp = await fetch(`${API}/models?pageSize=200`, {
      headers: { "x-goog-api-key": key },
    });
    if (!resp.ok) return [];
    const json = await resp.json();
    const names = (json.models || [])
      .filter(
        (m) =>
          (m.supportedGenerationMethods || []).includes("generateContent") &&
          /flash/i.test(m.name) &&
          !/(image|tts|live|audio|embedding|vision|robotics|computer)/i.test(m.name)
      )
      .map((m) => m.name.replace(/^models\//, ""));

    const stable = names.filter((n) => !/(preview|exp)/i.test(n));
    const rest = names.filter((n) => /(preview|exp)/i.test(n));
    const byNewest = (a, b) => b.localeCompare(a, undefined, { numeric: true });
    return [...stable.sort(byNewest), ...rest.sort(byNewest)].slice(0, 5);
  } catch (e) {
    return [];
  }
}

async function callGemini(model, key, userText) {
  const resp = await fetch(`${API}/models/${model}:generateContent`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": key,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [{ role: "user", parts: [{ text: "Client request:\n" + userText }] }],
      generationConfig: {
        temperature: 0.3,
        responseMimeType: "application/json",
      },
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`${model} (${resp.status}): ${errText.replace(/\s+/g, " ").slice(0, 160)}`);
  }

  const json = await resp.json();
  const parts =
    json.candidates &&
    json.candidates[0] &&
    json.candidates[0].content &&
    json.candidates[0].content.parts;
  const text = parts && parts.map((p) => p.text || "").join("");

  if (!text) throw new Error(`${model}: returned no text`);
  return validate(JSON.parse(cleanJson(text)));
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Use POST" });
  }

  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    return res.status(500).json({ error: "Server is missing GEMINI_API_KEY." });
  }

  let body = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch (e) {
      body = {};
    }
  }
  body = body || {};

  const userText = String(
    body.request || body.text || body.input || body.message || ""
  ).trim();

  if (!userText) {
    return res.status(400).json({ error: "Please enter a client request." });
  }
  if (userText.length > 4000) {
    return res.status(400).json({ error: "Request is too long (max 4000 characters)." });
  }

  const discovered = await discoverModels(key);
  const models = [...new Set([...discovered, ...FALLBACK_MODELS])];

  const errors = [];
  for (const model of models) {
    try {
      const brief = await callGemini(model, key, userText);
      return res.status(200).json(brief);
    } catch (e) {
      errors.push(e.message);
    }
  }

  return res
    .status(502)
    .json({ error: "AI service error: " + errors.slice(0, 3).join(" | ") });
};
