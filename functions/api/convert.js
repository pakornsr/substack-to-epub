/**
 * Cloudflare Pages Function: POST /api/convert
 * Converts a public Substack article URL into a clean EPUB 3.0 file with zero external dependencies.
 */

const TEXT_ENCODER = new TextEncoder();

// Precomputed CRC-32 lookup table for ZIP archive construction
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Builds an uncompressed (STORE) ZIP archive suitable for EPUB 3.0.
 * The first entry MUST be `mimetype` with no compression or extra fields per OCF spec.
 */
export function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = TEXT_ENCODER.encode(entry.name);
    const dataBytes =
      entry.data instanceof Uint8Array ? entry.data : TEXT_ENCODER.encode(String(entry.data));
    const crc = crc32(dataBytes);
    const size = dataBytes.length;

    // Local file header (30 bytes + filename)
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true); // Version needed to extract (2.0)
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Compression method: 0 (STORE)
    lv.setUint16(10, 0, true); // Mod time
    lv.setUint16(12, 0, true); // Mod date
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true); // Extra field length
    local.set(nameBytes, 30);

    localParts.push(local, dataBytes);

    // Central directory header (46 bytes + filename)
    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central directory signature
    cv.setUint16(4, 20, true); // Version made by
    cv.setUint16(6, 20, true); // Version needed
    cv.setUint16(8, 0x0800, true); // UTF-8 flag
    cv.setUint16(10, 0, true); // STORE
    cv.setUint16(12, 0, true); // Mod time
    cv.setUint16(14, 0, true); // Mod date
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true); // Extra length
    cv.setUint16(32, 0, true); // Comment length
    cv.setUint16(34, 0, true); // Disk number start
    cv.setUint16(36, 0, true); // Internal attrs
    cv.setUint32(38, 0, true); // External attrs
    cv.setUint32(42, offset, true); // Local header offset
    central.set(nameBytes, 46);

    centralParts.push(central);
    offset += local.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((acc, part) => acc + part.length, 0);

  // End of Central Directory record (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLength = offset + centralSize + eocd.length;
  const output = new Uint8Array(totalLength);
  let pos = 0;
  for (const part of localParts) {
    output.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    output.set(part, pos);
    pos += part.length;
  }
  output.set(eocd, pos);
  return output;
}

const NAMED_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  mdash: "\u2014",
  ndash: "\u2013",
  hellip: "\u2026",
  lsquo: "\u2018",
  rsquo: "\u2019",
  ldquo: "\u201c",
  rdquo: "\u201d",
  copy: "\u00a9",
  trade: "\u2122",
  bull: "\u2022",
};

export function decodeHtmlEntities(text) {
  if (!text) return "";
  return String(text).replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, ent) => {
    if (ent.startsWith("#x") || ent.startsWith("#X")) {
      const code = parseInt(ent.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (ent.startsWith("#")) {
      const code = parseInt(ent.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[ent] ?? match;
  });
}

export function escapeXml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function stripTags(html) {
  return decodeHtmlEntities(String(html || "").replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

export function isAllowedSubstackUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return { ok: false, error: "Please provide a valid http(s) Substack URL." };
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host.endsWith(".local") ||
      /^\d+\.\d+\.\d+\.\d+$/.test(host) ||
      host.includes(":")
    ) {
      return { ok: false, error: "This tool accepts Substack links only." };
    }
    const isSubstackHost = host === "substack.com" || host.endsWith(".substack.com");
    if (!isSubstackHost) {
      return { ok: false, error: "This tool accepts Substack links only." };
    }
    if (!parsed.pathname.includes("/p/") && !parsed.pathname.includes("/home/post/")) {
      return {
        ok: false,
        error: "Please paste a direct Substack article URL (e.g. https://publication.substack.com/p/article).",
      };
    }
    return { ok: true, url: parsed.toString() };
  } catch {
    return { ok: false, error: "Invalid URL format." };
  }
}

function extractMeta(html, attrName, attrValue) {
  const re1 = new RegExp(
    `<meta[^>]*${attrName}=["']${attrValue}["'][^>]*content=["']([^"']+)["'][^>]*>`,
    "i"
  );
  const re2 = new RegExp(
    `<meta[^>]*content=["']([^"']+)["'][^>]*${attrName}=["']${attrValue}["'][^>]*>`,
    "i"
  );
  const m = html.match(re1) || html.match(re2);
  return m ? decodeHtmlEntities(m[1]).trim() : "";
}

function extractJsonLd(html) {
  const scripts = [...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  for (const m of scripts) {
    try {
      const parsed = JSON.parse(m[1].trim());
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        if (item && (item["@type"] === "NewsArticle" || item["@type"] === "Article" || item.headline)) {
          return item;
        }
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }
  return null;
}

/**
 * Extracts balanced inner HTML of a div/article matching a starting regex.
 */
function extractBalancedBlock(html, openTagRegex) {
  const match = openTagRegex.exec(html);
  if (!match) return "";
  const tagName = (match[1] || "div").toLowerCase();
  const contentStart = match.index + match[0].length;
  const tokenRe = new RegExp(`<(\\/)?${tagName}\\b[^>]*>`, "gi");
  tokenRe.lastIndex = contentStart;

  let depth = 1;
  let tok;
  while ((tok = tokenRe.exec(html)) !== null) {
    const isClosing = Boolean(tok[1]);
    const isSelfClosing = tok[0].endsWith("/>");
    if (isSelfClosing) continue;
    depth += isClosing ? -1 : 1;
    if (depth === 0) {
      return html.slice(contentStart, tok.index);
    }
  }
  return "";
}

/**
 * Removes Substack interactive chrome (subscribe widgets, buttons, forms, scripts)
 * and converts article HTML into clean, well-formed XHTML.
 */
export function sanitizeArticleHtmlToXhtml(rawHtml) {
  let html = String(rawHtml || "");

  // Drop non-content elements completely
  const dropBlockTags = ["script", "style", "noscript", "iframe", "form", "button", "svg", "input", "textarea", "select"];
  for (const tag of dropBlockTags) {
    html = html.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, "gi"), "");
    html = html.replace(new RegExp(`<${tag}\\b[^>]*\\/?>`, "gi"), "");
  }

  // Strip HTML comments
  html = html.replace(/<!--[\s\S]*?-->/g, "");

  // Remove known Substack subscribe/CTA/share widget blocks
  const noisyClasses = [
    "subscription-widget",
    "subscribe-widget",
    "button-wrapper",
    "captioned-button-wrap",
    "paywall",
    "post-ufi",
    "like-button",
    "share-dialog",
    "image-link-expand",
  ];
  for (const cls of noisyClasses) {
    const clsRe = new RegExp(`<(div|section)\\b[^>]*class=["'][^"']*${cls}[^"']*["'][^>]*>`, "i");
    let guard = 0;
    while (clsRe.test(html) && guard < 25) {
      const m = clsRe.exec(html);
      if (!m) break;
      const inner = extractBalancedBlock(html.slice(m.index), new RegExp(`^<(div|section)\\b[^>]*>`, "i"));
      const fullLen = m[0].length + inner.length + `</${m[1]}>`.length;
      html = html.slice(0, m.index) + html.slice(m.index + fullLen);
      guard++;
    }
  }

  // Normalize HTML into safe XHTML tags using a lightweight stack-balancing tokenizer
  const ALLOWED_TAGS = new Set([
    "p", "h1", "h2", "h3", "h4", "h5", "h6",
    "blockquote", "ul", "ol", "li",
    "pre", "code", "strong", "b", "em", "i", "u", "s", "sup", "sub", "span",
    "a", "img", "figure", "figcaption", "br", "hr",
    "table", "thead", "tbody", "tr", "th", "td",
  ]);
  const VOID_TAGS = new Set(["br", "hr", "img"]);

  const tokenRe = /(<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s+[^<>]*?)?\/?>)/g;
  const tokens = html.split(tokenRe);
  const stack = [];
  const out = [];

  for (const token of tokens) {
    if (!token) continue;
    if (!token.startsWith("<")) {
      const decoded = decodeHtmlEntities(token);
      out.push(escapeXml(decoded));
      continue;
    }

    const closeMatch = token.match(/^<\/([a-zA-Z][a-zA-Z0-9:-]*)\s*>$/);
    if (closeMatch) {
      const tag = closeMatch[1].toLowerCase();
      if (!ALLOWED_TAGS.has(tag) || VOID_TAGS.has(tag)) continue;
      const idx = stack.lastIndexOf(tag);
      if (idx === -1) continue;
      while (stack.length > idx) {
        const popped = stack.pop();
        out.push(`</${popped}>`);
      }
      continue;
    }

    const openMatch = token.match(/^<([a-zA-Z][a-zA-Z0-9:-]*)(\s+[\s\S]*?)?(\/?)>$/);
    if (!openMatch) continue;

    const tag = openMatch[1].toLowerCase();
    const attrsRaw = openMatch[2] || "";
    const selfClosed = Boolean(openMatch[3]);

    if (!ALLOWED_TAGS.has(tag)) {
      continue;
    }

    let safeAttrs = "";
    if (tag === "a") {
      const hrefM = attrsRaw.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
      const rawHref = decodeHtmlEntities(hrefM?.[1] || hrefM?.[2] || hrefM?.[3] || "").trim();
      if (/^https?:\/\//i.test(rawHref) || /^mailto:/i.test(rawHref)) {
        safeAttrs = ` href="${escapeXml(rawHref)}"`;
      }
    } else if (tag === "img") {
      const srcM = attrsRaw.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
      const altM = attrsRaw.match(/\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      const rawSrc = decodeHtmlEntities(srcM?.[1] || srcM?.[2] || srcM?.[3] || "").trim();
      if (!/^https?:\/\//i.test(rawSrc)) {
        continue;
      }
      const rawAlt = decodeHtmlEntities(altM?.[1] || altM?.[2] || "").trim();
      safeAttrs = ` src="${escapeXml(rawSrc)}" alt="${escapeXml(rawAlt)}"`;
    }

    if (VOID_TAGS.has(tag) || selfClosed) {
      out.push(`<${tag}${safeAttrs}/>`);
    } else {
      // Auto-close nested <p> inside <p> to keep XHTML valid
      if (tag === "p" && stack[stack.length - 1] === "p") {
        stack.pop();
        out.push("</p>");
      }
      stack.push(tag);
      out.push(`<${tag}${safeAttrs}>`);
    }
  }

  while (stack.length > 0) {
    out.push(`</${stack.pop()}>`);
  }

  return out
    .join("")
    .replace(/<p>\s*<\/p>/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function extractSubstackArticle(html, sourceUrl) {
  const jsonLd = extractJsonLd(html);

  const h1Match = html.match(/<h1[^>]*class=["'][^"']*post-title[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i);
  const title =
    (jsonLd?.headline && decodeHtmlEntities(String(jsonLd.headline)).trim()) ||
    (h1Match && stripTags(h1Match[1])) ||
    extractMeta(html, "property", "og:title") ||
    (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]
      ? stripTags(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)[1])
      : "") ||
    "Substack Article";

  let author = "";
  if (jsonLd?.author) {
    const a = Array.isArray(jsonLd.author) ? jsonLd.author[0] : jsonLd.author;
    if (typeof a === "string") author = decodeHtmlEntities(a).trim();
    else if (a?.name) author = decodeHtmlEntities(String(a.name)).trim();
  }
  if (!author) {
    author =
      extractMeta(html, "name", "author") ||
      extractMeta(html, "property", "article:author") ||
      "Substack";
  }

  const subtitleMatch = html.match(/<h3[^>]*class=["'][^"']*subtitle[^"']*["'][^>]*>([\s\S]*?)<\/h3>/i);
  const subtitle = subtitleMatch ? stripTags(subtitleMatch[1]) : "";

  const langMatch = html.match(/<html[^>]*\blang=["']([a-zA-Z-]+)["']/i);
  const language = langMatch ? langMatch[1] : "en";

  // Try Substack body containers in priority order
  const rawBody =
    extractBalancedBlock(html, /<(div)\b[^>]*class=["'][^"']*\bavailable-content\b[^"']*["'][^>]*>/i) ||
    extractBalancedBlock(html, /<(div)\b[^>]*class=["'][^"']*\bbody\s+markup\b[^"']*["'][^>]*>/i) ||
    extractBalancedBlock(html, /<(div)\b[^>]*class=["'][^"']*\bmarkup\b[^"']*["'][^>]*>/i) ||
    extractBalancedBlock(html, /<(article)\b[^>]*>/i);

  const bodyXhtml = sanitizeArticleHtmlToXhtml(rawBody);
  const plainTextLen = stripTags(bodyXhtml).length;

  return {
    title,
    author,
    subtitle,
    language,
    sourceUrl,
    bodyXhtml,
    plainTextLen,
  };
}

export function buildEpubBytes(article) {
  const uuid =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `00000000-0000-4000-8000-${Date.now().toString(16).padStart(12, "0")}`;
  const modified = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

  const safeTitle = escapeXml(article.title);
  const safeAuthor = escapeXml(article.author);
  const safeLang = escapeXml(article.language || "en");

  const containerXml =
    '<?xml version="1.0"?>' +
    '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">' +
    "<rootfiles>" +
    '<rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>' +
    "</rootfiles>" +
    "</container>";

  const contentOpf =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="bookid" version="3.0">' +
    '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">' +
    `<dc:identifier id="bookid">urn:uuid:${uuid}</dc:identifier>` +
    `<dc:title>${safeTitle}</dc:title>` +
    `<dc:creator>${safeAuthor}</dc:creator>` +
    `<dc:language>${safeLang}</dc:language>` +
    `<meta property="dcterms:modified">${modified}</meta>` +
    "</metadata>" +
    "<manifest>" +
    '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>' +
    '<item id="article" href="article.xhtml" media-type="application/xhtml+xml"/>' +
    "</manifest>" +
    "<spine>" +
    '<itemref idref="article"/>' +
    "</spine>" +
    "</package>";

  const navXhtml =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">' +
    "<head><title>Contents</title></head>" +
    `<body><nav epub:type="toc"><ol><li><a href="article.xhtml">${safeTitle}</a></li></ol></nav></body>` +
    "</html>";

  const subtitleBlock = article.subtitle
    ? `<p class="subtitle">${escapeXml(article.subtitle)}</p>`
    : "";

  const articleXhtml =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    "<!DOCTYPE html>" +
    '<html xmlns="http://www.w3.org/1999/xhtml">' +
    `<head><title>${safeTitle}</title><meta charset="utf-8"/>` +
    "<style>body{font-family:serif;line-height:1.55;max-width:42em;margin:auto;padding:2em}img{max-width:100%;height:auto}h1{line-height:1.15}.subtitle{font-style:italic;color:#444}.meta{color:#666}a{color:#126b52}blockquote{border-left:3px solid #ccc;margin-left:0;padding-left:1em;color:#444}pre{overflow-x:auto;background:#f5f5f5;padding:.8em}</style>" +
    "</head>" +
    `<body><h1>${safeTitle}</h1>${subtitleBlock}<p class="meta">${safeAuthor}</p>${article.bodyXhtml}</body>` +
    "</html>";

  return buildZip([
    { name: "mimetype", data: "application/epub+zip" },
    { name: "META-INF/container.xml", data: containerXml },
    { name: "OEBPS/content.opf", data: contentOpf },
    { name: "OEBPS/nav.xhtml", data: navXhtml },
    { name: "OEBPS/article.xhtml", data: articleXhtml },
  ]);
}

export function sanitizeFilename(title) {
  const cleaned = decodeHtmlEntities(title || "substack-post")
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return `${cleaned || "substack-post"}.epub`;
}

function jsonError(message, status = 400) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

export async function handleConvertRequest(request, fetchImpl = fetch) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON payload.", 400);
  }

  const rawUrl = typeof body?.url === "string" ? body.url.trim() : "";
  const check = isAllowedSubstackUrl(rawUrl);
  if (!check.ok) {
    return jsonError(check.error, 400);
  }

  let upstream;
  try {
    upstream = await fetchImpl(check.url, {
      headers: {
        "user-agent":
          "Mozilla/5.0 (compatible; SubstackToEpub/1.0; +https://github.com/pakornsr/substack-to-epub)",
        accept: "text/html,application/xhtml+xml",
      },
      redirect: "follow",
    });
  } catch {
    return jsonError("Could not reach Substack. Please try again.", 502);
  }

  if (!upstream.ok) {
    return jsonError(`Failed to fetch article (HTTP ${upstream.status}).`, 502);
  }

  const html = await upstream.text();
  const article = extractSubstackArticle(html, check.url);

  if (!article.bodyXhtml || article.plainTextLen < 40) {
    return jsonError(
      "Could not extract public article content. This post may be subscriber-only or behind a paywall.",
      422
    );
  }

  const epubBytes = buildEpubBytes(article);
  const filename = sanitizeFilename(article.title);
  const asciiFilename = filename.replace(/[^\x20-\x7e]/g, "_") || "substack-post.epub";

  return new Response(epubBytes, {
    status: 200,
    headers: {
      "content-type": "application/epub+zip",
      "content-disposition": `attachment; filename="${asciiFilename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "cache-control": "no-store",
    },
  });
}

export async function onRequestPost(context) {
  return handleConvertRequest(context.request);
}
