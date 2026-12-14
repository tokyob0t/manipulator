import type { SearchResult } from "../shared/types";
import { parseClock } from "../util";

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";

function extractJson(html: string, marker: string): unknown | null {
  const markerAt = html.indexOf(marker);
  if (markerAt < 0) return null;
  const start = html.indexOf("{", markerAt);
  if (start < 0) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = start; index < html.length; index += 1) {
    const char = html[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(start, index + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function walk(node: unknown, visit: (node: any) => void): void {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit);
    return;
  }
  visit(node);
  for (const value of Object.values(node)) walk(value, visit);
}

function textOf(node: any): string | null {
  if (!node) return null;
  if (typeof node.simpleText === "string") return node.simpleText;
  if (Array.isArray(node.runs) && node.runs.length > 0) {
    return node.runs.map((run: any) => run.text ?? "").join("") || null;
  }
  return null;
}

function thumbnailOf(node: any): string | null {
  const thumbs = node?.thumbnail?.thumbnails;
  if (!Array.isArray(thumbs) || thumbs.length === 0) return null;
  const url: string = thumbs[thumbs.length - 1]?.url ?? "";
  if (!url) return null;
  return url.startsWith("//") ? `https:${url}` : url;
}

export async function youtubeSearch(query: string): Promise<SearchResult[]> {
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&hl=en`;
  const response = await fetch(url, {
    headers: {
      "user-agent": USER_AGENT,
      "accept-language": "en-US,en;q=0.9",
      cookie: "CONSENT=YES+cb; SOCS=CAI",
    },
    signal: AbortSignal.timeout(15_000),
  });

  if (!response.ok) throw new Error(`YouTube respondio ${response.status}`);

  const html = await response.text();
  const data = extractJson(html, "ytInitialData");
  if (!data) throw new Error("No pude leer los resultados de YouTube");

  const seen = new Set<string>();
  const results: SearchResult[] = [];

  walk(data, (node) => {
    const video = node.videoRenderer;
    if (!video?.videoId || seen.has(video.videoId)) return;
    seen.add(video.videoId);
    results.push({
      provider: "youtube",
      url: `https://www.youtube.com/watch?v=${video.videoId}`,
      title: textOf(video.title) ?? "Sin titulo",
      subtitle: textOf(video.ownerText),
      thumbnail: thumbnailOf(video),
      durationSec: parseClock(video.lengthText?.simpleText ?? ""),
    });
  });

  return results.slice(0, 24);
}
