
// BriefReady Round 3 - Gemini backend
// Keeps GEMINI_API_KEY secure on the server.

const API = "https://generativelanguage.googleapis.com/v1beta";
const MODELS = [
  "gemini-2.5-flash",
  "gemini-flash-latest",
  "gemini-2.5-flash-lite",
  "gemini-2.0-flash"
];

const VAGUE_TERMS = [
  "user-friendly",
  "user friendly",
  "fast",
  "quick",
  "modern",
  "modern design",
  "easy to use",
  "intuitive",
  "attractive",
  "professional",
  "responsive",
  "complete functionality",
  "high quality",
  "scalable",
  "secure",
  "affordable",
  "ASAP"
];

function findVagueTerms(request) {
  const found = [];
  const lower = request.toLowerCase();

  for (const term of VAGUE_TERMS) {
    const index = lower.indexOf(term.toLowerCase());
    if (index !== -1) {
      const quote = request.slice(index, index + term.length);
      found.push({
        term: quote,
        explanation: `"${quote}" needs a measurable or specific definition.`,
        question: `What exactly do you mean by "${quote}"? Please provide a specific expectation or example.`
      });
    }
  }
  return found;
}

function cleanJson(value) {
  return String(value || "")
    .replace(/```json/gi, "")
    .replace(/```/g, "")
    .trim();
}

function validate(data, request) {
  const confirmed = Array.isArray(data.confirmed_requirements)
    ? data.confirmed_requirements
    : [];

  const unclear = Array.isArray(data.unclear_requirements)
    ? data.unclear_requirements
    : [];

  const missing = Array.isArray(data.missing_details)
    ? data.missing_details
    : [];

  const vague = findVagueTerms(request);

  // Verify every supporting quote against the original request.
  function verify(item, status) {
    const quote = String(item.evidence_quote || "").trim();
    const valid = quote && request.includes(quote);

    return {
      requirement: String(item.requirement || item.detail || ""),
      status: valid ? status : "Unclear",
      evidence_quote: valid ? quote : "",
      reason: valid
        ? String(item.reason || "")
        : "No exact supporting quote was verified in the original request."
    };
  }

  const requirements = [
    ...confirmed.map(item => verify(item, "Confirmed")),
    ...unclear.map(item => verify(item, "Unclear")),
    ...missing.map(item => ({
      requirement: String(item.detail || item.requirement || ""),
      status: "Missing",
      evidence_quote: "",
      reason: String(item.why_it_matters || item.reason || "Not specified in the client request.")
    }))
  ];

  return {
    summary: String(data.summary || ""),
    requirements,
    confirmed_requirements: requirements
      .filter(item => item.status === "Confirmed"),
    unclear_requirements: requirements
      .filter(item => item.status === "Unclear"),
    missing_details: missing.map(item => ({
      detail: String(item.detail || item.requirement || ""),
      why_it_matters: String(item.why_it_matters || "")
    })),
    vague_terms: vague,
    questions: [
      ...(Array.isArray(data.questions) ? data.questions.map(String) : []),
      ...vague.map(item => item.question)
    ]
  };
}

async function callGemini(model, key, request) {
  const systemPrompt = `
You are BriefReady, a careful project requirement analyst.

Analyze the client's original request.

Return ONLY valid JSON in this exact structure:
{
  "summary": "Short project summary",
  "confirmed_requirements": [
    {
      "requirement": "Requirement",
      "evidence_quote": "Exact copied words from client request",
      "reason": "Why these words confirm it"
    }
  ],
  "unclear_requirements": [
    {
      "requirement": "Requirement",
      "evidence_quote": "Exact copied words from client request, if available",
      "reason": "What remains ambiguous"
    }
  ],
  "missing_details": [
    {
      "detail": "Unspecified detail",
      "why_it_matters": "Why it matters"
    }
  ],
  "questions": ["Specific questions for the client"]
}

Rules:
- Never invent client requirements.
- Evidence quotes must be exact and copied from the request.
- Do not mark a requirement Confirmed without direct evidence.
- Vague expressions should be treated as Unclear when their meaning is not defined.
- Missing details must not have fabricated evidence.
- Keep everything concise.
`;

  const response = await fetch(
    `${API}/models/${model}:generateContent`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": key
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: systemPrompt }]
        },
        contents: [{
          role: "user",
          parts: [{ text: "Original client request:\n" + request }]
        }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: "application/json"
        }
      })
    }
  );

  if (!response.ok) {
    throw new Error(`Gemini error: ${response.status}`);
  }

  const result = await response.json();
  const parts = result.candidates?.[0]?.content?.parts || [];
  const output = parts.map(part => part.text || "").join("");

  if (!output) throw new Error("AI returned an empty response.");

  return validate(JSON.parse(cleanJson(output)), request);
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Use POST." });
  }

  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    return res.status(500).json({
      error: "Server is missing GEMINI_API_KEY."
    });
  }

  let body = req.body || {};
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      return res.status(400).json({ error: "Invalid request format." });
    }
  }

  const request = String(body.request || "").trim();

  if (!request) {
    return res.status(400).json({
      error: "Please enter a client request."
    });
  }

  if (request.length > 4000) {
    return res.status(400).json({
      error: "Request is too long. Maximum 4000 characters."
    });
  }

  const errors = [];

  for (const model of MODELS) {
    try {
      const result = await callGemini(model, key, request);
      return res.status(200).json(result);
    } catch (error) {
      errors.push(error.message);
    }
  }

  return res.status(502).json({
    error: "AI service is temporarily unavailable. Please try again."
  });
};
