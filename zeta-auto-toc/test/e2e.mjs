// 실제 브라우저에 확장을 설치하고, 제타 주소에 연습용 화면을 띄워 확인한다. 진짜 제타나 AI 서버에는 접속하지 않는다.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const html = await readFile("test/mock-chat.html", "utf8");
const state = [{ id: "first-guide", role: "guide", text: "" }];
for (let i = 1; i <= 160; i++) state.push({ id: `message-MESSAGE-${i}-x`, role: i % 2 ? "bot" : "me", text: `켜기전대화 ${i}번. ${"이야기가 이어진다. ".repeat((i * 7) % 19)}` });

const calls = [];
const api = createServer((req, res) => {
  // 실제 구글 서버처럼 다른 사이트의 접근을 허용하지 않는다. 확장의 접속 권한만으로 통해야 한다.
  if (req.method === "OPTIONS") return res.writeHead(403).end();
  let body = "";
  req.on("data", (d) => (body += d)).on("end", () => {
    const valid = req.headers["x-goog-api-key"] === "test-key";
    res.writeHead(valid ? 200 : 400, { "content-type": "application/json" });
    if (!valid) return res.end(JSON.stringify({ error: { code: 400, status: "INVALID_ARGUMENT", details: [{ reason: "API_KEY_INVALID" }] } }));
    if (req.method === "GET") return res.end(JSON.stringify({ name: "models/gemini-3.5-flash-lite" }));
    const sent = JSON.parse(body);
    calls.push({ ...sent, url: req.url });
    const start = Number(/\[(\d+)\][^\n]*공항에 도착/.exec(sent.input)?.[1] ?? 0);
    const text = JSON.stringify({ changed: start > 0, start, level: "chapter", title: start ? "공항에서의 재회" : "" });
    res.end(JSON.stringify({ id: "x", status: "completed", steps: [{ type: "thought", signature: "s" }, { type: "model_output", content: [{ type: "text", text }] }] }));
  });
}).listen(8799, "127.0.0.1");

const profile = await mkdtemp(join(tmpdir(), "zeta-toc-"));
const ext = resolve(".test-build/ext");
const ctx = await chromium.launchPersistentContext(profile, {
  channel: "msedge", headless: false, viewport: null, // 화면 배율이 100%가 아닌 PC에서 채팅창 폭이 틀어지지 않게 배율을 고정한다
  ignoreDefaultArgs: ["--disable-extensions"],
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, "--force-device-scale-factor=1", "--window-size=1200,900", "--window-position=-2400,0"],
});
const step = (s) => console.log("통과:", s);
try {
  await ctx.route("https://zeta-ai.io/**", (r) => r.fulfill({ contentType: "text/html", body: `<!doctype html><body style="margin:0;background:#000"><iframe sandbox="allow-scripts allow-same-origin" style="display:block;margin:auto;border:0;width:480px;height:800px" src="https://frame.pingpong.ai/v2/index.html#run=1&host=https%3A%2F%2Fzeta-ai.io"></iframe>` }));
  await ctx.route("https://frame.pingpong.ai/**", (r) => {
    const url = r.request().url();
    if (url.endsWith("/api/state")) return r.fulfill({ json: state });
    if (url.endsWith("/api/save")) { state.push(...JSON.parse(r.request().postData())); return r.fulfill({ json: {} }); }
    return r.fulfill({ contentType: "text/html", body: html });
  });
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker", { timeout: 15000 }));
  const id = new URL(sw.url()).host;
  const page = ctx.pages()[0];
  await page.goto("https://zeta-ai.io/ko/rooms/room-1");
  const chat = () => page.frames().find((f) => f.url().includes("frame.pingpong.ai"));
  const rail = () => page.frameLocator("iframe").locator("#zeta-auto-toc");
  await rail().locator(".track").waitFor();
  step("스크롤바 목차가 나타남");

  const panel = await ctx.newPage();
  panel.on("pageerror", (e) => console.log("패널 오류", e.message));
  await panel.addInitScript(() => { if (globalThis.chrome?.tabs) chrome.tabs.query = async () => window.__tab; });
  const tab = await sw.evaluate(async () => (await chrome.tabs.query({})).filter((t) => t.url?.includes("zeta-ai.io")).map(({ id, url }) => ({ id, url })));
  await panel.addInitScript((t) => { window.__tab = t; }, tab);

  const openPanel = async () => { await panel.goto(`chrome-extension://${id}/panel.html`); await panel.locator("#main").waitFor(); };
  await openPanel();
  const toc = () => sw.evaluate(async () => (await chrome.storage.local.get("toc:room-1"))["toc:room-1"]);
  const until = async (f, what, ms = 8000) => { const end = Date.now() + ms; for (;;) { const v = await f(); if (v) return v; if (Date.now() > end) throw new Error("시간 초과: " + what); await new Promise((r) => setTimeout(r, 100)); } };

  // 목차 표시가 실제 메시지 위치와 같은지: 그 메시지를 화면 가운데로 보낸 뒤 손잡이 가운데와 표시의 높이를 비교한다
  const aligned = async (hid, needle) => {
    await panel.locator(`li[data-id="${hid}"] .go`).evaluate((b) => b.click());
    await page.bringToFront(); // 실제 옆 패널처럼 채팅 화면이 보이는 상태로 둔다
    const read = () => chat().evaluate(([hid, needle]) => {
      const log = document.querySelector("[role=log]"), root = document.getElementById("zeta-auto-toc").shadowRoot;
      const row = [...log.querySelectorAll("[data-index]")].find((e) => e.textContent.includes(needle));
      const mark = root.querySelector(`.mark[data-id="${hid}"]`);
      if (!row || !mark) return null;
      const r = row.getBoundingClientRect(), l = log.getBoundingClientRect();
      const off = r.top + Math.min(r.height, l.height) / 2 - (l.top + l.height / 2); // 화면 가운데에서 벗어난 거리
      const left = log.scrollHeight - log.clientHeight, up = left + log.scrollTop;
      const atEnd = Math.abs(log.scrollTop) < 2 || up < 2;
      if (Math.abs(off) > 2 && !atEnd) return null;
      const t = root.querySelector(".thumb").getBoundingClientRect();
      return { off, atEnd, thumb: (t.top + t.bottom) / 2, mark: mark.getBoundingClientRect().top };
    }, [hid, needle]);
    // 0.5초 간격으로 두 번 같은 자리에 있으면 이동이 끝난 것으로 본다
    let shots = 0;
    const r = await until(async () => {
      const a = await read();
      if (process.env.DEBUG && shots++ < 12) console.log(JSON.stringify(await chat().evaluate((needle) => {
        const log = document.querySelector("[role=log]"), row = [...log.querySelectorAll("[data-index]")].find((e) => e.textContent.includes(needle));
        const root = document.getElementById("zeta-auto-toc").shadowRoot;
        return { top: log.scrollTop, sh: log.scrollHeight, off: row && row.getBoundingClientRect().top - log.getBoundingClientRect().top, idx: row?.dataset.index, marks: root.querySelectorAll(".mark").length, more: root.querySelector(".more").textContent };
      }, needle)), await panel.locator("#notice").textContent());
      if (!a) return null;
      await page.waitForTimeout(500);
      const b = await read();
      return b && Math.abs(a.thumb - b.thumb) < 0.5 ? b : null;
    }, `이동: ${needle}`, 25000);
    console.log("  표시와 손잡이 차이", (r.mark - r.thumb).toFixed(1), "px · 화면 가운데에서", r.off.toFixed(1), "px", r.atEnd ? "(맨 끝이라 비교 제외)" : "");
    if (!r.atEnd) assert.ok(Math.abs(r.thumb - r.mark) <= 1, `어긋남 ${r.thumb} / ${r.mark}`);
    return r;
  };

  await page.bringToFront();
  // 1. 옛날 대화에 직접 추가 → 새로고침하면 +1 → 누르면 불러와서 정확히 이동
  await until(async () => chat().evaluate(() => { const l = document.querySelector("[role=log]"); if (l.querySelector('[data-id="message-MESSAGE-50-x"]')) { l.querySelector('[data-id="message-MESSAGE-50-x"]').scrollIntoView(); return true; } l.scrollTop -= 600; return false; }), "50번까지 올리기", 25000);
  await page.waitForTimeout(400);
  await panel.fill("#title", "옛날 장면");
  await panel.click("#add button");
  const old = (await until(async () => (await toc())?.headings[0], "직접 추가"));
  const oldText = /MESSAGE-(\d+)-/.exec(old.key)[1];
  await page.waitForTimeout(900);
  await page.reload();
  await rail().locator(".more:not([hidden])").waitFor();
  assert.equal(await rail().locator(".more").textContent(), "+1");
  assert.equal(await rail().locator(".mark").count(), 0);
  step("불러오기 전에는 +1");
  await openPanel();
  await aligned(old.id, `켜기전대화 ${oldText}번.`);
  assert.equal(await rail().locator(".more:not([hidden])").count(), 0);
  step("불러온 뒤 +1이 사라지고 표시와 실제 위치가 일치 (1px 이내)");

  // 2. 자동 목차: 켠 뒤 10턴
  await panel.click("summary");
  await panel.fill("#apiKey", "wrong-key");
  await panel.click("#key button");
  await panel.getByText("API 키가 올바르지 않아요").waitFor();
  await panel.fill("#apiKey", "test-key");
  await panel.click("#key button");
  await panel.getByText("키가 저장되어 있어요").waitFor();
  await panel.click("#auto");
  await page.bringToFront();
  await until(async () => (await toc()).auto?.on, "켜기");
  await page.bringToFront();
  for (let i = 1; i <= 10; i++) {
    await chat().evaluate((i) => window.turn(`새대화 ${i}`, i === 6 ? "공항에 도착했다. 서윤이 기다리고 있었다." : `새대답 ${i}. ${"말을 이어 갔다. ".repeat(i % 3 === 2 || i === 10 ? 260 : i * 2)}`), i);
    if (i === 9) { await page.waitForTimeout(2200); assert.equal(calls.length, 0); }
    else await page.waitForTimeout(2200);
  }
  const ai = await until(async () => (await toc()).headings.find((h) => h.source === "ai"), "자동 목차", 15000);
  assert.equal(calls.length, 1);
  assert.equal(ai.title, "공항에서의 재회");
  assert.equal(calls[0].url, "/v1beta/interactions");
  assert.equal(calls[0].store, false);
  assert.ok(!JSON.stringify(calls).includes("켜기전대화") && !JSON.stringify(calls).includes("옛날 장면"));
  assert.ok([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].every((n) => calls[0].input.includes(`새대화 ${n}\n`)) && calls[0].input.includes("새대답 10"));
  step("10턴째에 한 번만 확인하고 자동 목차 생성, 켜기 전 대화는 보내지 않음");
  await page.waitForTimeout(300);
  await aligned(ai.id, "공항에 도착");
  await mkdir("docs", { recursive: true });
  await page.waitForTimeout(200);
  await page.bringToFront();
  const shown = await chat().evaluate(() => {
    const root = document.getElementById("zeta-auto-toc").shadowRoot, r = root.querySelector(".rail").getBoundingClientRect();
    if (innerWidth !== 480) throw new Error("채팅창 폭이 " + innerWidth);
    return { left: r.left, right: r.right, width: innerWidth, client: document.documentElement.clientWidth, log: document.querySelector("[role=log]").getBoundingClientRect().right, dpr: devicePixelRatio };
  });
  console.log("  화면 폭", JSON.stringify(shown));
  await rail().locator(".rail").hover({ timeout: 3000 }).catch((e) => { console.log("  원인", e.message.split("\n").slice(0, 14).join(" | ")); throw e; });
  await page.waitForTimeout(300);
  await page.screenshot({ path: "docs/screen-chat.png" });
  await panel.screenshot({ path: "docs/screen-panel.png" });

  // 3. 새로고침 뒤에도 같은 메시지
  await page.reload();
  await rail().locator(`.mark[data-id="${ai.id}"]`).waitFor({ state: "attached" });
  await openPanel();
  await aligned(ai.id, "공항에 도착");
  step("새로고침 뒤에도 자동 목차가 같은 메시지를 가리킴");

  // 4. 다른 기기에서 나눈 대화는 건너뜀
  for (let i = 0; i < 60; i++) state.push({ id: `message-MESSAGE-p${i}-x`, role: i % 2 ? "bot" : "me", text: `폰대화 ${i}` });
  await page.reload();
  await until(async () => (await toc()).auto.tail === "message-MESSAGE-p59-x", "이어지지 않는 구간 건너뛰기", 10000);
  assert.ok(!JSON.stringify(await sw.evaluate(() => chrome.storage.local.get("buf:room-1"))).includes("폰대화"));
  step("다른 기기에서 나눈 구간은 읽지 않고 건너뜀");

  await openPanel();
  const mid = await aligned(ai.id, "공항에 도착");
  assert.ok(!mid.atEnd);
  await aligned(old.id, `켜기전대화 ${oldText}번.`);
  step("AI 목차와 직접 만든 목차 모두 실제 위치와 일치");

  // 5. 고치기, 삭제, 되돌리기, 끄기
  await openPanel();
  const li = panel.locator(`li[data-id="${ai.id}"]`);
  await li.getByLabel("제목 고치기").click();
  await li.locator("input").fill("공항 재회");
  await li.locator("input").press("Enter");
  await until(async () => (await toc()).headings.some((h) => h.title === "공항 재회"), "고치기");
  await li.getByLabel("기본으로 바꾸기").click();
  await until(async () => (await toc()).headings.some((h) => h.id === ai.id && h.level === 2), "단계 바꾸기");
  await li.getByLabel("목차 삭제").click();
  await until(async () => (await toc()).headings.length === 1, "삭제");
  await panel.getByLabel("삭제 되돌리기").click();
  await until(async () => (await toc()).headings.length === 2, "되돌리기");
  await panel.click("#auto");
  await until(async () => (await toc()).auto.on === false, "끄기");
  await chat().evaluate(() => window.turn("끈 뒤의 말", "끈 뒤의 답"));
  await page.waitForTimeout(2500);
  assert.ok(!(await sw.evaluate(async () => "buf:room-1" in (await chrome.storage.local.get(null)))));
  assert.equal(calls.length, 1);
  step("고치기·단계 변경·삭제·되돌리기, 끈 뒤에는 모으지 않음");
  console.log("모두 통과");
} finally {
  await ctx.close();
  api.close();
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}
