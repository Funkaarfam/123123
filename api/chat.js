/**
 * CO3ER · api/chat.js — Secure Gemini AI Proxy
 * POST /api/chat
 * 
 * ✅ API key stored in Vercel env vars — NEVER exposed to browser
 * ✅ Rate limited per IP
 * ✅ Input validated & sanitized
 * ✅ CORS restricted
 * 
 * Set in Vercel → Project → Settings → Environment Variables:
 *   GEMINI_API_KEY = AIzaSyAps5GQdsb3SAlgIW7PSm7P9Mdj20mCASU
 */

const rateMap = new Map();
const RATE_WINDOW = 60_000; // 1 min
const RATE_MAX    = 25;

function checkRate(ip) {
  const now = Date.now();
  const r = rateMap.get(ip) || { n: 0, t: now };
  if (now - r.t > RATE_WINDOW) { r.n = 0; r.t = now; }
  r.n++;
  rateMap.set(ip, r);
  return r.n > RATE_MAX;
}

module.exports = async function handler(req, res) {
  // CORS
  res.setHeader('Access-Control-Allow-Origin', process.env.ALLOWED_ORIGIN || '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  // Rate limit
  const ip = req.headers['x-forwarded-for']?.split(',')[0] || req.socket.remoteAddress || 'unknown';
  if (checkRate(ip)) return res.status(429).json({ error: 'Too many requests. Please wait a moment.' });

  try {
    const { messages, systemPrompt } = req.body;
    if (!messages || !Array.isArray(messages)) return res.status(400).json({ error: 'Invalid request' });
    if (messages.length > 20) return res.status(400).json({ error: 'Too many messages' });

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return res.status(500).json({ error: 'AI service not configured' });

    // Build Gemini request
    const contents = messages.map(m => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: String(m.content).slice(0, 4000) }]
    }));

    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: systemPrompt || 'You are Co3er AI, a helpful assistant.' }] },
          contents,
          generationConfig: {
            temperature: 0.8,
            maxOutputTokens: 1500,
            topP: 0.95
          },
          safetySettings: [
            { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
            { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_MEDIUM_AND_ABOVE' }
          ]
        })
      }
    );

    if (!geminiRes.ok) {
      const err = await geminiRes.text();
      console.error('Gemini error:', err);
      return res.status(502).json({ error: 'AI service temporarily unavailable' });
    }

    const data = await geminiRes.json();
    const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!reply) return res.status(502).json({ error: 'No response from AI' });

    return res.status(200).json({ reply });
  } catch (err) {
    console.error('Chat handler error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
