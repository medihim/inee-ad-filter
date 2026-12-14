export default function handler(req, res) {
  res.status(200).json({ ok: true, apiKey: Boolean(process.env.ANTHROPIC_API_KEY), accessCode: Boolean(process.env.ACCESS_CODE) });
}
