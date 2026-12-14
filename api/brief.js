
'use strict';

const {
  validateInput,
  validateAnalysis,
  detectVague,
  buildPrompt,
  BACKEND_TIMEOUT_MS
} = require('../lib/logic');

const send = (res, code, body) => res.status(code).json(body);

// Fixed Gemini model
const MODEL = 'gemini-3.5-flash-lite';

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return send(res, 405, { error: 'Use POST.' });
  }

  let body = req.body;

  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      return send(res, 400, {
        error: 'Malformed JSON body.'
      });
    }
  }

  const bad = validateInput(body);
  if (bad) return send(res, 400, { error: bad });

  const key = process.env.GEMINI_API_KEY;
  const model = MODEL;

  if (!key) {
    return send(res, 500, {
      error: 'Server is not configured (GEMINI_API_KEY).'
    });
  }

  const ms = Math.min(
    Number(process.env.BRIEF_TIMEOUT_MS) || BACKEND_TIMEOUT_MS,
    27000
  );

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);

  const text = body.request.trim();

  try {
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        signal: ctl.signal,
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': key
        },
        body: JSON.stringify({
          contents: [{
            parts: [{
              text: buildPrompt({
                title: body.title,
                client: body.client,
                request: text
              })
            }]
          }],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json'
          }
        })
      }
    );

    if (!r.ok) {
      const errorData = await r.json().catch(() => null);
      const message =
        errorData?.error?.message || 'No additional details';

      console.error(
        'Gemini API error:',
        r.status,
        String(message).slice(0, 500)
      );

      return send(res, r.status === 429 ? 429 : 502, {
        error: r.status === 429
          ? 'AI rate limit reached. Try again shortly.'
          : 'Gemini API request failed.',
        diagnosticCode: r.status
      });
    }

    const data = await r.json().catch(() => null);

    if (!data || typeof data !== 'object') {
      return send(res, 502, {
        error: 'The AI service returned an unreadable response.'
      });
    }

    if (data.promptFeedback?.blockReason) {
      return send(res, 422, {
        error: 'The AI declined to process this request (blocked by safety filters).'
      });
    }

    const cand = Array.isArray(data.candidates)
      ? data.candidates[0]
      : null;

    if (!cand) {
      return send(res, 502, {
        error: 'The AI returned no result. Please retry.'
      });
    }

    if (
      ['SAFETY', 'RECITATION', 'PROHIBITED_CONTENT', 'BLOCKLIST']
        .includes(cand.finishReason)
    ) {
      return send(res, 422, {
        error: 'The AI response was blocked. Try rewording the request.'
      });
    }

    const parts =
      cand.content && Array.isArray(cand.content.parts)
        ? cand.content.parts
        : [];

    const raw = parts
      .map(p => (p && p.text) || '')
      .join('')
      .trim();

    if (!raw) {
      return send(res, 502, {
        error: 'The AI returned an empty response. Please retry.'
      });
    }

    // Parse JSON even if the response contains Markdown fences or extra text.
    let parsed;

    try {
      const cleaned = raw
        .replace(/```json/gi, '')
        .replace(/```/g, '')
        .trim();

      const start = cleaned.indexOf('{');
      const end = cleaned.lastIndexOf('}');

      if (start === -1 || end === -1 || end < start) {
        throw new Error('No JSON object found');
      }

      parsed = JSON.parse(cleaned.slice(start, end + 1));
    } catch {
      return send(res, 502, {
        error: 'The AI returned invalid JSON. Please retry.'
      });
    }

    let analysis;

    try {
      analysis = validateAnalysis(parsed, text);
    } catch {
      return send(res, 502, {
        error: 'The AI response failed validation. Please retry.'
      });
    }

    const have = analysis.ambiguities.map(
      a => a.phrase.toLowerCase()
    );

    analysis.localVagueHints = detectVague(text).filter(
      v => !have.some(h => h.includes(v))
    );

    return send(res, 200, {
      meta: {
        model,
        analyzedAt: new Date().toISOString()
      },
      analysis
    });

  } catch (e) {
    if (e && e.name === 'AbortError') {
      return send(res, 504, {
        error: 'The AI took too long to respond. Please try again.'
      });
    }

    console.error(
      'Brief backend error:',
      e && e.name,
      e && e.message
    );

    return send(res, 502, {
      error: 'Could not reach the AI service.'
    });

  } finally {
    clearTimeout(timer);
  }
};
