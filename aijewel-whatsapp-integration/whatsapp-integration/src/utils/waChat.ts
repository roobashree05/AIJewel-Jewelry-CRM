import zlib from "zlib";
import crypto from "crypto";
import { toCSV } from "./csv";

/**
 * WhatsApp "Export chat" support (import + export).
 *
 * Import reads the .txt that WhatsApp itself produces (Android and iPhone
 * layouts, 12h/24h clocks, DD/MM and MM/DD dates, multi-line messages) — or
 * the .zip that iPhone / "Include media" exports wrap it in.
 * Message text is stored exactly as exported; nothing is rewritten.
 *
 * Export writes the same Android layout, so an exported chat can be
 * re-imported (here or on another CRM) without losing anything.
 */

export interface ParsedMessage {
  sender: string;
  text: string;
  y: number; mo: number; d: number; h: number; mi: number; s: number;
}

export interface ParsedChat {
  messages: ParsedMessage[];
  participants: { name: string; count: number }[];
  dateOrder: "DMY" | "MDY" | "YMD";
  skippedSystem: number;
}

// Invisible direction marks WhatsApp sprinkles into exports.
const LEADING_INVISIBLE = /^[\u200e\u200f\u202a-\u202e\ufeff]+/;
const ANY_INVISIBLE = /[\u200e\u200f\u202a-\u202e\ufeff]/g;

const DATE = String.raw`(\d{1,4}[\/.\-]\d{1,2}[\/.\-]\d{1,4})`;
const TIME = String.raw`(\d{1,2}[:.]\d{2}(?:[:.]\d{2})?)\s?([AaPp]\.?\s?[Mm]\.?)?`;
const ANDROID = new RegExp(`^${DATE},?\\s+${TIME}\\s+-\\s+([\\s\\S]*)$`);
const IOS = new RegExp(`^\\[${DATE},?\\s+${TIME}\\]\\s+([\\s\\S]*)$`);

function to24(h: number, ampm: string | undefined): number {
  if (!ampm) return h;
  const pm = /p/i.test(ampm);
  if (pm && h < 12) return h + 12;
  if (!pm && h === 12) return 0;
  return h;
}

interface RawEntry { dp: number[]; ymd: boolean; h: number; mi: number; s: number; rest: string; }

export function parseWhatsAppChat(input: string): ParsedChat {
  const lines = input.replace(/\r\n?/g, "\n").split("\n");
  const raws: RawEntry[] = [];

  for (let i = 0; i < lines.length; i++) {
    const original = lines[i];
    const norm = original.replace(LEADING_INVISIBLE, "").replace(/[\u202f\u00a0]/g, " ");
    const m = ANDROID.exec(norm) || IOS.exec(norm);
    if (m) {
      const dp = m[1].split(/[\/.\-]/).map((x) => parseInt(x, 10));
      const tp = m[2].split(/[:.]/).map((x) => parseInt(x, 10));
      raws.push({
        dp,
        ymd: m[1].split(/[\/.\-]/)[0].length === 4,
        h: to24(tp[0], m[3]),
        mi: tp[1],
        s: tp[2] || 0,
        rest: m[4],
      });
    } else if (raws.length) {
      // Continuation of a multi-line message.
      raws[raws.length - 1].rest += "\n" + original;
    }
  }

  // Decide DD/MM vs MM/DD from the whole file (a day > 12 settles it).
  const dmy = raws.filter((r) => !r.ymd);
  let order: "DMY" | "MDY" | "YMD" = "DMY";
  if (raws.length && raws.every((r) => r.ymd)) order = "YMD";
  else if (dmy.some((r) => r.dp[0] > 12)) order = "DMY";
  else if (dmy.some((r) => r.dp[1] > 12)) order = "MDY";

  const messages: ParsedMessage[] = [];
  let skippedSystem = 0;
  const counts = new Map<string, number>();

  for (const r of raws) {
    let y: number, mo: number, d: number;
    if (r.ymd) [y, mo, d] = r.dp;
    else if (order === "MDY") { mo = r.dp[0]; d = r.dp[1]; y = r.dp[2]; }
    else { d = r.dp[0]; mo = r.dp[1]; y = r.dp[2]; }
    if (y < 100) y += 2000;
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || r.h > 23 || r.mi > 59) { skippedSystem++; continue; }

    const rest = r.rest;
    const colon = rest.indexOf(": ");
    const firstNl = rest.indexOf("\n");
    // No "Name: " prefix => WhatsApp system line (encryption notice, "X added Y", ...).
    if (colon <= 0 || colon > 80 || (firstNl !== -1 && colon > firstNl)) { skippedSystem++; continue; }

    const sender = rest.slice(0, colon).replace(ANY_INVISIBLE, "").trim();
    const text = rest.slice(colon + 2).replace(LEADING_INVISIBLE, "").replace(/\s+$/, "");
    if (!sender) { skippedSystem++; continue; }

    messages.push({ sender, text, y, mo, d, h: r.h, mi: r.mi, s: r.s });
    counts.set(sender, (counts.get(sender) || 0) + 1);
  }

  const participants = [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);

  return { messages, participants, dateOrder: order, skippedSystem };
}

/** Export timestamps are the phone's local time; the DB stores UTC ("YYYY-MM-DD HH:MM:SS"). */
export function toSqlUtc(m: ParsedMessage, tzOffsetMinutes: number): string {
  // tzOffsetMinutes follows JS getTimezoneOffset(): UTC - local, in minutes (IST = -330).
  const t = Date.UTC(m.y, m.mo - 1, m.d, m.h, m.mi, m.s) + tzOffsetMinutes * 60000;
  const iso = new Date(t).toISOString();
  return iso.slice(0, 10) + " " + iso.slice(11, 19);
}

/**
 * Stable id per imported message so importing the same file twice never
 * duplicates it. `occurrence` keeps genuinely repeated messages
 * (e.g. two "ok" in the same minute) as separate rows.
 */
export function importProviderId(waId: string, sqlUtc: string, direction: string, body: string, occurrence: number): string {
  const h = crypto.createHash("sha1").update([waId, sqlUtc, direction, body, occurrence].join("\u0001")).digest("hex");
  return "import:" + h;
}

/** Pulls the chat .txt out of a WhatsApp export .zip (stored or deflated). */
export function extractTxtFromZip(buf: Buffer): string | null {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  let fallback: string | null = null;

  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commLen = buf.readUInt16LE(p + 32);
    const lho = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commLen;

    if (!/\.txt$/i.test(name) || name.includes("__MACOSX")) continue;
    const lnLen = buf.readUInt16LE(lho + 26);
    const leLen = buf.readUInt16LE(lho + 28);
    const start = lho + 30 + lnLen + leLen;
    const data = buf.subarray(start, start + csize);
    let out: Buffer | null = null;
    if (method === 0) out = data;
    else if (method === 8) out = zlib.inflateRawSync(data);
    if (!out) continue;
    const text = out.toString("utf8");
    if (/_chat\.txt$/i.test(name) || /^WhatsApp Chat/i.test(name.split("/").pop() || "")) return text;
    if (fallback === null) fallback = text;
  }
  return fallback;
}

/** Accepts either { text } (plain .txt) or { fileBase64 } (.zip or .txt as base64). */
export function resolveChatText(body: any): { text?: string; error?: string } {
  if (body && typeof body.text === "string" && body.text.length) return { text: body.text };
  if (body && typeof body.fileBase64 === "string" && body.fileBase64.length) {
    const buf = Buffer.from(body.fileBase64, "base64");
    if (buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b) {
      try {
        const t = extractTxtFromZip(buf);
        if (!t) return { error: "No chat .txt found inside that zip file." };
        return { text: t };
      } catch {
        return { error: "Could not read that zip file." };
      }
    }
    return { text: buf.toString("utf8") };
  }
  return { error: "No chat file received." };
}

// ---------------- Export ----------------

const pad = (n: number) => String(n).padStart(2, "0");

/** DB UTC string -> local Date parts, using the browser's getTimezoneOffset(). */
function localParts(sqlUtc: string, tzOffsetMinutes: number) {
  const [datePart, timePart] = sqlUtc.split(" ");
  const [y, mo, d] = datePart.split("-").map(Number);
  const [h, mi, s] = (timePart || "00:00:00").split(":").map(Number);
  const local = new Date(Date.UTC(y, mo - 1, d, h, mi, s || 0) - tzOffsetMinutes * 60000);
  return {
    y: local.getUTCFullYear(), mo: local.getUTCMonth() + 1, d: local.getUTCDate(),
    h: local.getUTCHours(), mi: local.getUTCMinutes(), s: local.getUTCSeconds(),
  };
}

interface ExportMsg { direction: string; body: string | null; status?: string; created_at: string; }

/** Same layout WhatsApp's own Android export uses: "DD/MM/YYYY, HH:MM - Name: text". */
export function formatChatTxt(msgs: ExportMsg[], opts: { contactName: string; businessName: string; tzOffsetMinutes: number }): string {
  return msgs
    .map((m) => {
      const p = localParts(m.created_at, opts.tzOffsetMinutes);
      const who = m.direction === "outbound" ? opts.businessName : opts.contactName;
      return `${pad(p.d)}/${pad(p.mo)}/${p.y}, ${pad(p.h)}:${pad(p.mi)} - ${who}: ${m.body ?? ""}`;
    })
    .join("\n") + "\n";
}

export function formatChatCsv(msgs: ExportMsg[], opts: { contactName: string; businessName: string; tzOffsetMinutes: number }): string {
  const rows = msgs.map((m) => {
    const p = localParts(m.created_at, opts.tzOffsetMinutes);
    return {
      date_time: `${p.y}-${pad(p.mo)}-${pad(p.d)} ${pad(p.h)}:${pad(p.mi)}:${pad(p.s)}`,
      direction: m.direction,
      sender: m.direction === "outbound" ? opts.businessName : opts.contactName,
      message: m.body ?? "",
      status: m.status || "",
    };
  });
  // BOM so Excel opens non-English text (Tamil, Hindi, Arabic...) correctly.
  return "\ufeff" + toCSV(["date_time", "direction", "sender", "message", "status"], rows);
}
