import test from "node:test";
import assert from "node:assert/strict";
import {
  isAllowedSubstackUrl,
  extractSubstackArticle,
  buildEpubBytes,
  handleConvertRequest,
  sanitizeFilename,
} from "../functions/api/convert.js";

test("rejects non-Substack and private URLs", () => {
  assert.equal(isAllowedSubstackUrl("https://example.com/p/test").ok, false);
  assert.equal(isAllowedSubstackUrl("http://127.0.0.1/p/test").ok, false);
  assert.equal(isAllowedSubstackUrl("https://garymarcus.substack.com/").ok, false);
  assert.equal(isAllowedSubstackUrl("https://garymarcus.substack.com/p/demo-post").ok, true);
});

test("decodes HTML entities in filenames cleanly", () => {
  assert.equal(
    sanitizeFilename("You Still Can&#x27;t Time The Bottom: A/B Test"),
    "You Still Can't Time The Bottom AB Test.epub"
  );
});

test("extracts article HTML, strips subscribe widgets, and generates valid EPUB 3.0 zip", async () => {
  const sampleHtml = `<!doctype html>
  <html lang="en">
  <head>
    <title>Sample Post</title>
    <script type="application/ld+json">
      {"@type":"NewsArticle","headline":"Why Good Writing Matters &amp; Scales","author":{"name":"Jane Doe"}}
    </script>
  </head>
  <body>
    <h1 class="post-title">Why Good Writing Matters &amp; Scales</h1>
    <h3 class="subtitle">A practical note on clarity</h3>
    <div class="available-content">
      <div class="body markup">
        <p>First paragraph with <a href="https://example.com?a=1&b=2">a link</a> and <strong>bold text</strong>.</p>
        <div class="subscription-widget"><form><input type="email"/><button>Subscribe</button></form></div>
        <figure><img src="https://substackcdn.com/image/fetch/demo.jpg" alt="Chart & Notes"></figure>
        <p>Second paragraph explaining offline reading on Kindle &amp; Apple Books.<br>Line two.</p>
      </div>
    </div>
  </body>
  </html>`;

  const req = new Request("http://localhost/api/convert", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url: "https://demo.substack.com/p/good-writing" }),
  });

  const fakeFetch = async () => new Response(sampleHtml, { status: 200 });
  const res = await handleConvertRequest(req, fakeFetch);

  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/epub+zip");
  assert.match(res.headers.get("content-disposition") || "", /Why Good Writing Matters & Scales\.epub/);

  const bytes = new Uint8Array(await res.arrayBuffer());
  // ZIP local file header signature PK\x03\x04
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);
  assert.equal(bytes[2], 0x03);
  assert.equal(bytes[3], 0x04);

  const textView = new TextDecoder("latin1").decode(bytes);
  assert.match(textView, /application\/epub\+zip/);
  assert.match(textView, /OEBPS\/content\.opf/);
  assert.match(textView, /OEBPS\/nav\.xhtml/);
  assert.match(textView, /OEBPS\/article\.xhtml/);
  assert.doesNotMatch(textView, /Subscribe/);
});

test("returns 422 when article body is missing or paywalled", async () => {
  const req = new Request("http://localhost/api/convert", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url: "https://demo.substack.com/p/paywalled" }),
  });
  const fakeFetch = async () =>
    new Response("<html><body><h1>Locked Post</h1><div class='paywall'>Subscribe</div></body></html>", {
      status: 200,
    });
  const res = await handleConvertRequest(req, fakeFetch);
  assert.equal(res.status, 422);
});
