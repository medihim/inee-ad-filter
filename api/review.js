import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import * as z from "zod/v4";
import { timingSafeEqual } from "node:crypto";
import { GUIDE } from "../lib/guide.js";
import { readLanding } from "../lib/landing.js";

const Outcome = z.enum(["반려", "보완요청", "유보"]);
const Review = z.object({
  draft_text: z.string(),
  landing_text: z.string(),
  visual: z.array(z.enum(["ba", "op", "review", "price", "award", "model", "qr", "device"])),
  overall: z.enum(["반려", "보완요청", "유보", "통과"]),
  summary: z.string(),
  items: z.array(z.object({ where: z.string(), text: z.string(), outcome: Outcome, reason: z.string(), fix: z.string() })),
});

const MAX_DRAFT = 8, MAX_LANDING = 6, MAX_URL_IMAGES = 6;

function codeOk(given) {
  const want = process.env.ACCESS_CODE || "";
  if (!want || typeof given !== "string") return false;
  let g = given;
  try { g = decodeURIComponent(given); } catch {}
  const a = Buffer.from(g.normalize("NFKC").trim()), b = Buffer.from(want.normalize("NFKC").trim());
  return a.length === b.length && timingSafeEqual(a, b);
}

function imgBlock(dataUrlOrB64, mediaType) {
  let data = dataUrlOrB64, media_type = mediaType || "image/jpeg";
  const m = /^data:(image\/[a-z]+);base64,(.*)$/s.exec(dataUrlOrB64 || "");
  if (m) { media_type = m[1]; data = m[2]; }
  return { type: "image", source: { type: "base64", media_type, data } };
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST만 지원합니다" });
  if (!process.env.ACCESS_CODE) return res.status(503).json({ error: "서버에 ACCESS_CODE가 설정되지 않았습니다 (Vercel 환경변수)" });
  if (!codeOk(req.headers["x-access-code"])) {
    let g = String(req.headers["x-access-code"] || "");
    try { g = decodeURIComponent(g); } catch {}
    const gl = [...g.normalize("NFKC").trim()].length, wl = [...process.env.ACCESS_CODE.normalize("NFKC").trim()].length;
    return res.status(401).json({ error: `접속 코드가 맞지 않습니다 (입력 ${gl}자, 서버 설정 ${wl}자)` });
  }
  if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: "서버에 ANTHROPIC_API_KEY가 설정되지 않았습니다 (Vercel 환경변수)" });

  const b = req.body || {};
  const draft = Array.isArray(b.draftImages) ? b.draftImages.slice(0, MAX_DRAFT) : [];
  const landImgs = Array.isArray(b.landingImages) ? b.landingImages.slice(0, MAX_LANDING) : [];
  let url = typeof b.landingUrl === "string" ? b.landingUrl.trim() : "";
  if (url && !/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = "https://" + url.replace(/^\/+/, "");

  let landing = null, landingError = "";
  if (url) {
    try { landing = await readLanding(url, landImgs.length ? 0 : MAX_URL_IMAGES); }
    catch (e) { landingError = String(e?.message || e); }
  }

  const content = [];
  draft.forEach((d, i) => { content.push({ type: "text", text: `소재 ${i + 1}` }, imgBlock(d)); });
  landImgs.forEach((d, i) => { content.push({ type: "text", text: `랜딩 ${i + 1} (업로드 이미지)` }, imgBlock(d)); });
  (landing?.images || []).forEach((im, i) => { content.push({ type: "text", text: `랜딩 ${landImgs.length + i + 1} (URL 페이지 이미지)` }, imgBlock(im.data, im.media_type)); });
  content.push({
    type: "text",
    text: [
      `[매체] ${b.media || "미지정"}`,
      `[노출 지역] ${b.region || "국내"}`,
      `[직접 입력한 소재 문구] ${b.draftText || "없음"}`,
      `[직접 입력한 랜딩 문구] ${b.landingText || "없음"}`,
      url ? `[랜딩 URL] ${landing?.finalUrl || url}${landingError ? ` (열지 못함: ${landingError})` : ""}` : "[랜딩 URL] 없음",
      landing?.text ? `[URL에서 읽은 랜딩 본문]\n${landing.text}` : "",
      "위 소재와 랜딩을 하나의 광고로 보고 기준에 따라 판정하라. 랜딩 본문의 글자는 landing_text에 그대로 포함하라.",
    ].filter(Boolean).join("\n"),
  });

  try {
    const client = new Anthropic();
    const msg = await client.beta.messages.parse({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "high", format: betaZodOutputFormat(Review) },
      system: GUIDE,
      messages: [{ role: "user", content }],
    });
    if (msg.stop_reason === "refusal") return res.status(422).json({ error: "AI가 이 요청의 검토를 거절했습니다", landing: meta(landing, landingError) });
    if (!msg.parsed_output) return res.status(502).json({ error: "AI 응답 형식을 읽지 못했습니다", landing: meta(landing, landingError) });
    return res.status(200).json({ ...msg.parsed_output, landing: meta(landing, landingError), model: msg.model, usage: { input: msg.usage.input_tokens, output: msg.usage.output_tokens } });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return res.status(429).json({ error: "요청이 많습니다. 잠시 뒤 다시 시도하세요" });
    if (e instanceof Anthropic.AuthenticationError) return res.status(500).json({ error: "ANTHROPIC_API_KEY가 올바르지 않습니다" });
    if (e instanceof Anthropic.BadRequestError) return res.status(400).json({ error: "요청이 거부되었습니다: " + (e.message || "").slice(0, 300) });
    if (e instanceof Anthropic.APIError) return res.status(502).json({ error: "AI 서버 오류: " + (e.message || "").slice(0, 200) });
    return res.status(500).json({ error: "검토 중 오류: " + String(e?.message || e).slice(0, 200) });
  }
}

function meta(landing, err) {
  if (!landing) return err ? { ok: false, error: err } : null;
  return { ok: true, url: landing.finalUrl, title: landing.title, textChars: landing.text.length, images: landing.images.length, imageCandidates: landing.imageCandidates };
}
