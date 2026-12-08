// Vercel serverless function: POST /api/brief  { request: "vague client text" }
// Needs env var ANTHROPIC_API_KEY (set it in Vercel project settings, never in code).

const SYSTEM = `You turn vague client project requests into clear project briefs.
Return ONLY valid JSON, no markdown, with exactly this shape:
{
  "summary": "one-sentence plain-language summary of what the client wants",
  "confirmed": ["requirements the client explicitly stated"],
  "missing": [{"item": "detail that is absent or unclear", "why": "why it matters for the project"}],
  "questions": ["specific question to ask the client, ordered by importance"]
}
Rules:
- "confirmed" must only contain things the client actually said. Never invent or assume requirements.
- "missing" covers things like goal, audience, scope, budget, timeline, platform, content, branding, success criteria, constraints.
- Write 5-8 "questions". Each must be concrete, answerable, and non-leading.
- If the request is too short or not a project request, still return the JSON with empty "confirmed" and questions that find out what is needed.`;

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST" });

  const text = String((req.body && req.body.request) || "").trim();
  if (text.length < 5) return res.status(400).json({ error: "Please enter a client request." });
  if (text.length > 4000) return res.status(400).json({ error: "Request is too long (max 4000 characters)." });
  if (!process.env.ANTHROPIC_API_KEY) return res.status(500).json({ error: "Server is missing ANTHROPIC_API_KEY." });

  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": process.env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-sonnet-5-5",
        max_tokens: 1200,
        system: SYSTEM,
        messages: [{ role: "user", content: "Client request:\n" + text }],
      }),
    });

    if (!r.ok) {
      const detail = await r.text();
      return res.status(502).json({ error: "AI service error (" + r.status + ").", detail: detail.slice(0, 300) });
    }

    const data = await r.json();
    const raw = (data.content || []).map((b) => b.text || "").join("");
    const clean = raw.replace(/```json|```/g, "").trim();
    const brief = JSON.parse(clean);
    return res.status(200).json(brief);
  } catch (e) {
    return res.status(500).json({ error: "Could not generate a brief. Try again." });
  }
}
