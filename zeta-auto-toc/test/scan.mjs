// "지금 바로 찾기"를 확인한다. 진짜 제타나 AI 서버에는 접속하지 않는다.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
const html = await readFile("test/mock-chat.html", "utf8");
const MOVES = [10, 30, 36, 60, 100, 116]; // 상황이 바뀌는 메시지 번호
const state = Array.from({ length: 122 }, (_, i) => i ? { id: `message-MESSAGE-${i}-x`, role: i % 2 ? "bot" : "me", text: `대화<${i}> ${MOVES.includes(i) ? `장소이동${i} ` : ""}${"이야기가 이어진다. ".repeat((i * 7) % 23)}`.replace(/[<>]/g, "#") } : { id: "first-guide", role: "guide", text: "" });
const calls = [];
let refuse = false;
const api = createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d)).on("end", () => {
    const sent = JSON.parse(body);
    calls.push(sent);
    res.writeHead(refuse ? 400 : 200, { "content-type": "application/json" });
    if (refuse) return res.end(JSON.stringify({ error: { code: "safety" } }));
    const changes = [...sent.input.matchAll(/^\[(\d+)\][^\n]*장소이동(\d+)/gm)].map((m) => ({ start: Number(m[1]), level: "section", title: `이동 ${m[2]}` }));
    res.end(JSON.stringify({ status: "completed", steps: [{ type: "model_output", content: [{ type: "text", text: JSON.stringify({ changes }) }] }] }));
  });
}).listen(8798, "127.0.0.1");
const profile = await mkdtemp(join(tmpdir(), "zeta-scan-"));
const ext = resolve(".test-build/ext-8798");
const ctx = await chromium.launchPersistentContext(profile, { channel: "msedge", headless: false, viewport: null, ignoreDefaultArgs: ["--disable-extensions"],
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, "--force-device-scale-factor=1", "--window-size=1200,900", "--window-position=-2400,0", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"] });
const pass = (s) => console.log("통과:", s);
try {
  await ctx.route("https://zeta-ai.io/**", (r) => r.fulfill({ contentType: "text/html", body: `<!doctype html><meta charset="utf-8"><body style="margin:0"><div data-testid="chat-header-profile"><span>바깥 제목줄</span></div><iframe sandbox="allow-scripts allow-same-origin" style="border:0;width:480px;height:700px" src="https://frame.pingpong.ai/v2/index.html#host=https%3A%2F%2Fzeta-ai.io"></iframe>` }));
  await ctx.route("https://frame.pingpong.ai/**", (r) => r.request().url().endsWith("/api/state") ? r.fulfill({ json: state }) : r.fulfill({ contentType: "text/html", body: html.replace(/<header>.*?<\/header>/, "") }));
  await ctx.route("https://zeta-ai.io/ko/plots/**", (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html><meta charset=utf-8><title>제타</title><h3>소개 페이지 제목</h3><h3>소개</h3>" }));
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker", { timeout: 15000 }));
  const heading = (n, title) => ({ id: `h${n}`, key: `message-MESSAGE-${n}-x`, title, level: 2, source: "me", createdAt: n });
  await sw.evaluate((h) => chrome.storage.local.set({ geminiKey: "k", "toc:scan": { headings: [h] } }), heading(108, "직접 만든 목차"));
  const page = ctx.pages()[0];
  await page.goto("https://zeta-ai.io/ko/rooms/scan");
  await page.frameLocator("iframe").locator("#zeta-auto-toc .track").waitFor({ state: "attached" });
  const f = page.frames().find((x) => x.url().includes("pingpong"));
  const tab = await sw.evaluate(async () => (await chrome.tabs.query({})).filter((t) => t.url?.includes("zeta-ai.io")).map(({ id, url }) => ({ id, url })));
  // 패널을 다른 창에 띄워 채팅 화면이 가려지지 않게 한다
  const waitPanel = ctx.waitForEvent("page");
  await sw.evaluate(() => chrome.windows.create({ url: "about:blank", width: 420, height: 800 }));
  const panel = await waitPanel;
  await panel.addInitScript((t) => { if (globalThis.chrome?.tabs) chrome.tabs.query = async () => t; }, tab);
  await panel.setViewportSize({ width: 420, height: 760 });
  await panel.goto(`chrome-extension://${new URL(sw.url()).host}/panel.html`);
  await panel.locator("#main").waitFor();
  await page.waitForTimeout(500);
  const toc = () => sw.evaluate(async () => (await chrome.storage.local.get("toc:scan"))["toc:scan"].headings);
  const press = async (n) => {
    await panel.fill("#turns", String(n));
    await panel.click("#scan button");
    await panel.waitForFunction(() => !document.querySelector("#scan button").disabled, null, { timeout: 45000 });
    return panel.locator("#scanState").textContent();
  };
  const sentNumbers = () => [...calls[calls.length - 1].input.matchAll(/#(\d+)#/g)].map((m) => Number(m[1]));
  const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

  await f.evaluate(() => { document.querySelector("[role=log]").scrollTop = -500; });
  await page.waitForTimeout(400);
  let text = await press(3);
  assert.deepEqual(sentNumbers(), range(116, 121));
  assert.equal((await toc()).length, 1);
  assert.match(text, /^추가된 목차 없음\n목차는 최소 5턴마다 생성됩니다\.$/);
  pass("3턴이면 딱 3턴만 보내고, 검사 구간 밖의 목차와 4턴 거리여도 추가하지 않음");
  assert.ok(Math.abs((await f.evaluate(() => document.querySelector("[role=log]").scrollTop)) + 500) < 3);
  pass("끝나면 보던 자리로 돌아옴");

  text = await press(50);
  assert.deepEqual(sentNumbers(), range(22, 121));
  let hs = await toc();
  assert.deepEqual(hs.slice(1).map((h) => [h.key, h.title, h.level]), [["message-MESSAGE-30-x", "이동 30", 1], ["message-MESSAGE-60-x", "이동 60", 2]]);
  assert.equal(text, "목차 2개 추가: 이동 30, 이동 60.\n목차는 최소 5턴마다 생성됩니다.");
  assert.equal(await panel.locator("#name").textContent(), "바깥 제목줄");
  const bar = await panel.locator("#settings").boundingBox();
  assert.ok(Math.abs(bar.y + bar.height - 760) < 1);
  pass("채팅 이름이 보이고 AI 설정은 패널 맨 아래에 붙어 있음");
  pass(`50턴을 순서대로 빠짐없이 읽고 여러 개 추가 · "${text}"`);
  const show = async (n, path) => {
    await panel.click(`#list li:nth-child(${n}) .go`);
    await panel.waitForFunction((n) => document.querySelector(`#list li:nth-child(${n})`).matches(".now"), n);
    await panel.mouse.move(5, 600);
    await panel.screenshot({ path });
  };
  await show(1, ".test-build/now-major.png");
  await show(2, ".test-build/now-basic.png");
  await page.evaluate(() => { document.querySelector("[data-testid]").remove(); document.head.insertAdjacentHTML("beforeend", `<link rel="canonical" href="https://zeta-ai.io/ko/plots/abc-1/profile">`); });
  await panel.waitForFunction(() => document.querySelector("#name").textContent === "소개 페이지 제목", null, { timeout: 5000 });
  pass("제목줄이 없으면 캐릭터 소개 페이지에서 제목을 읽음");
  await panel.click("#settings summary");
  await panel.screenshot({ path: ".test-build/panel-open.png" });
  await panel.click("#settings summary");
  text = await press(50);
  assert.equal((await toc()).length, 3);
  assert.match(text, /^추가된 목차 없음/);
  pass("다시 눌러도 같은 자리에 겹쳐 만들지 않음");

  const before = calls.length;
  for (const bad of ["0", "51", ""]) { await panel.fill("#turns", bad); await panel.click("#scan button"); }
  await page.waitForTimeout(500);
  assert.equal(calls.length, before);
  pass("1~50을 벗어나면 보내지 않음");
  refuse = true;
  assert.match(await press(1), /분석하지 않겠다고/);
  refuse = false;
  await sw.evaluate(() => chrome.storage.local.set({ "toc:scan": { headings: [] } }));
  await panel.fill("#turns", "50"); await panel.click("#scan button"); await page.waitForTimeout(300);
  await f.evaluate(() => document.dispatchEvent(new WheelEvent("wheel", { bubbles: true })));
  await panel.getByText("직접 움직여서 멈췄어요").waitFor({ timeout: 5000 });
  pass("거절당하거나 도중에 직접 스크롤하면 이유를 알려 줌");

  // 설명서에 넣을 패널 그림
  await page.evaluate(() => document.body.insertAdjacentHTML("afterbegin", `<div data-testid="chat-header-profile">비 오는 날의 서윤</div>`));
  await sw.evaluate((h) => chrome.storage.local.set({ "toc:scan": { headings: h, auto: { on: true, period: 1, tail: "message-MESSAGE-121-x", waiting: 3 } } }),
    [[4, "우산을 빌려준 날", 1], [22, "카페에서 다시 만남", 2], [48, "말하지 못한 비밀", 2], [70, "다투고 헤어진 밤", 1], [96, "공항에서의 재회", 1], [112, "함께 돌아가는 길", 2]].map(([n, title, level]) => ({ ...heading(n, title), level })));
  await panel.reload();
  await panel.getByText("비 오는 날의 서윤").waitFor();
  await panel.click("#list li:nth-child(5) .go");
  await panel.waitForFunction(() => document.querySelector("#list li:nth-child(5)").matches(".now"));
  await panel.mouse.move(5, 650);
  await panel.evaluate(() => document.activeElement.blur());
  await panel.screenshot({ path: "docs/screen-panel.png", clip: { x: 0, y: 0, width: 420, height: 760 } });
  console.log("모두 통과");
} finally { await ctx.close(); api.close(); await rm(profile, { recursive: true, force: true }).catch(() => {}); }
