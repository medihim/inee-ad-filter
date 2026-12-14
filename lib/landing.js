// 랜딩 URL을 서버에서 열어 본문 글자와 주요 이미지를 가져온다.
import { lookup } from "node:dns/promises";
import net from "node:net";

const UA = "Mozilla/5.0 (compatible; AdReviewBot/1.0)";

function isPrivate(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  const v = ip.toLowerCase();
  return v === "::1" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80") || v === "::";
}

async function assertPublic(u) {
  const url = new URL(u);
  if (!/^https?:$/.test(url.protocol)) throw new Error("http 또는 https 주소만 열 수 있습니다");
  const addrs = await lookup(url.hostname, { all: true });
  if (!addrs.length || addrs.some((a) => isPrivate(a.address))) throw new Error("내부망 주소는 열 수 없습니다");
  return url;
}

async function get(u, ms) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    await assertPublic(u);
    return await fetch(u, { signal: ctrl.signal, redirect: "follow", headers: { "user-agent": UA, "accept-language": "ko,en;q=0.8" } });
  } finally {
    clearTimeout(t);
  }
}

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", middot: "·" };
function decode(s) {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
}

export function extract(html, base) {
  const title = decode((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "").trim();
  const metas = [...html.matchAll(/<meta[^>]+(?:name|property)=["'](description|og:description|og:title)["'][^>]*content=["']([^"']*)["']/gi)].map((m) => decode(m[2]));
  const imgSrc = [];
  const push = (s) => {
    if (!s || s.startsWith("data:")) return;
    try {
      const abs = new URL(decode(s.trim()), base).href;
      if (/\.(svg|ico)(\?|$)/i.test(abs)) return;
      if (/(favicon|sprite|icon[-_]|\/icons?\/|blank\.|spacer|pixel|tracking)/i.test(abs)) return;
      if (!imgSrc.includes(abs)) imgSrc.push(abs);
    } catch {}
  };
  for (const m of html.matchAll(/<meta[^>]+property=["']og:image["'][^>]*content=["']([^"']+)["']/gi)) push(m[1]);
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    const pick = (attr) => (tag.match(new RegExp(attr + `=["']([^"']+)["']`, "i")) || [])[1];
    push(pick("data-src") || pick("data-original") || pick("src") || (pick("srcset") || "").split(",")[0].trim().split(" ")[0]);
  }
  for (const m of html.matchAll(/background(?:-image)?\s*:\s*url\(["']?([^"')]+)["']?\)/gi)) push(m[1]);
  const alts = [...html.matchAll(/<img\b[^>]*alt=["']([^"']+)["']/gi)].map((m) => decode(m[1])).filter((a) => a.length > 1);
  const body = html
    .replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(br|\/p|\/div|\/li|\/h\d|\/tr|\/section)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  const text = decode(body)
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
  return { title, metas, text, alts, imgSrc };
}

export async function readLanding(url, maxImages) {
  const res = await get(url, 12000);
  if (!res.ok) throw new Error(`페이지 응답 ${res.status}`);
  const ct = res.headers.get("content-type") || "";
  if (!/html/i.test(ct)) throw new Error("HTML 페이지가 아닙니다");
  const html = (await res.text()).slice(0, 3_000_000);
  const info = extract(html, res.url || url);
  const images = [];
  for (const src of info.imgSrc) {
    if (images.length >= maxImages) break;
    try {
      const r = await get(src, 8000);
      const type = (r.headers.get("content-type") || "").split(";")[0].trim();
      if (!r.ok || !/^image\/(jpeg|png|webp|gif)$/.test(type)) continue;
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length < 8000 || buf.length > 3_500_000) continue; // 아이콘·초대형 제외
      images.push({ src, media_type: type, data: buf.toString("base64") });
    } catch {}
  }
  const text = [info.title && `제목: ${info.title}`, ...info.metas.map((m) => `메타: ${m}`), info.text, info.alts.length ? `이미지 대체 텍스트: ${info.alts.join(" / ")}` : ""]
    .filter(Boolean)
    .join("\n")
    .slice(0, 20000);
  return { finalUrl: res.url || url, title: info.title, text, images, imageCandidates: info.imgSrc.length };
}
