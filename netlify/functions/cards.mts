import { getStore } from "@netlify/blobs";
import type { Config, Context } from "@netlify/functions";

const STORE_NAME = "christmas-cards";
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const ID_RE = /^[a-z0-9]{6,16}$/i;
const VALID_LAYOUTS = new Set(["classic", "duo", "hero", "grid4", "strip", "note"]);
const VALID_THEMES = new Set(["ivory", "crimson", "pine", "frost"]);
const VALID_FONTS = new Set(["script", "brush", "hand", "serif"]);
const VALID_BORDERS = new Set(["dashed", "double", "solid", "minimal"]);
const VALID_STICKERS = new Set(["stHolly", "heart", "stStar", "stCane", "gift", "stTree", "stFlake", "stHat", "stSpark"]);

function makeId(len = 8): string {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < len; i++) {
    out += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return out;
}

function sanitizeCard(raw: unknown) {
  if (!raw || typeof raw !== "object") return null;
  const d = raw as Record<string, unknown>;
  const str = (v: unknown, max: number, fallback = "") =>
    typeof v === "string" ? v.slice(0, max) : fallback;

  const layout = str(d.l, 16, "classic");
  const theme = str(d.th, 16, "ivory");
  const font = str(d.f, 16, "script");
  const border = str(d.b, 16, "dashed");

  const stickers = Array.isArray(d.k)
    ? d.k.slice(0, 30).flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const s = item as Record<string, unknown>;
        const isTag = Boolean(s.t);
        const id = str(s.id, 24);
        if (!isTag && !VALID_STICKERS.has(id)) return [];
        return [{
          t: isTag ? 1 : 0,
          id: isTag ? "" : id,
          tx: isTag ? str(s.tx, 60, "Merry & Bright") : "",
          x: Math.max(0, Math.min(340, Number(s.x) || 170)),
          y: Math.max(0, Math.min(480, Number(s.y) || 200)),
          sc: Math.max(0.5, Math.min(2, Number(s.sc) || 1)),
          r: Math.round(Number(s.r) || 0) % 360,
        }];
      })
    : [];

  const photos = Array.isArray(d.p)
    ? d.p.slice(0, 4).map((p) =>
        typeof p === "string" && p.startsWith("data:image/") && p.length <= 950_000 ? p : null
      )
    : [];

  return {
    g: str(d.g, 120, "Dear Friend,"),
    m: str(d.m, 1500),
    s0: str(d.s0, 80, "With love,"),
    s1: str(d.s1, 120, "Your Name"),
    l: VALID_LAYOUTS.has(layout) ? layout : "classic",
    th: VALID_THEMES.has(theme) ? theme : "ivory",
    f: VALID_FONTS.has(font) ? font : "script",
    b: VALID_BORDERS.has(border) ? border : "dashed",
    k: stickers,
    p: photos,
  };
}

export default async (req: Request, context: Context) => {
  const store = getStore({ name: STORE_NAME, consistency: "strong" });

  if (req.method === "GET") {
    const id = context.params.id ?? "";
    if (!ID_RE.test(id)) {
      return Response.json({ error: "Invalid card id" }, { status: 400 });
    }
    const card = await store.get(id, { type: "json" });
    if (card === null) {
      return Response.json({ error: "Card not found" }, { status: 404 });
    }
    return Response.json(card, {
      headers: { "Cache-Control": "public, max-age=3600" },
    });
  }

  if (req.method === "POST") {
    const text = await req.text();
    if (text.length > 3_200_000) {
      return Response.json({ error: "Card payload too large" }, { status: 413 });
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return Response.json({ error: "Invalid JSON" }, { status: 400 });
    }

    const card = sanitizeCard(parsed);
    if (!card) {
      return Response.json({ error: "Invalid card payload" }, { status: 400 });
    }

    for (let attempt = 0; attempt < 4; attempt++) {
      const id = makeId(8);
      const { modified } = await store.setJSON(id, card, { onlyIfNew: true });
      if (modified) {
        return Response.json({ id }, { status: 201 });
      }
    }
    return Response.json({ error: "Could not allocate card id" }, { status: 500 });
  }

  return Response.json({ error: "Method not allowed" }, { status: 405 });
};

export const config: Config = {
  path: ["/api/cards", "/api/cards/:id"],
  method: ["GET", "POST"],
};
