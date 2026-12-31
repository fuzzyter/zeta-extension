// 손잡이 끌기, 배경 효과, 우클릭 추가, +n 위치를 확인한다. 진짜 제타에는 접속하지 않는다.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
const html = await readFile("test/mock-chat.html", "utf8");
const state = Array.from({ length: 121 }, (_, i) => i ? { id: `message-MESSAGE-${i}-x`, role: i % 2 ? "bot" : "me", text: `대화 ${i}번. ${"이야기가 이어진다. ".repeat((i * 7) % 19)}` } : { id: "first-guide", role: "guide", text: "" });
const profile = await mkdtemp(join(tmpdir(), "zeta-drag-"));
const ext = resolve(".test-build/ext");
const ctx = await chromium.launchPersistentContext(profile, { channel: "msedge", headless: false, viewport: null, ignoreDefaultArgs: ["--disable-extensions"],
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, "--force-device-scale-factor=1", "--window-size=1200,900", "--window-position=-2400,0"] });
let bad = 0;
try {
  await ctx.route("https://zeta-ai.io/**", (r) => r.fulfill({ contentType: "text/html", body: `<!doctype html><body style="margin:0"><div style="overflow:hidden"><iframe sandbox="allow-scripts allow-same-origin" style="display:block;border:0;width:480px;height:700px;margin-top:${r.request().url().endsWith("cut") ? -100 : 0}px" src="https://frame.pingpong.ai/v2/index.html#host=https%3A%2F%2Fzeta-ai.io${r.request().url().endsWith("cut") ? "&menu=1" : ""}"></iframe></div>` }));
  await ctx.route("https://frame.pingpong.ai/**", (r) => r.request().url().endsWith("/api/state") ? r.fulfill({ json: state }) : r.fulfill({ contentType: "text/html", body: html }));
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker", { timeout: 15000 }));
  await sw.evaluate(() => chrome.storage.local.set({ "toc:drag": { headings: [{ id: "h", key: "message-MESSAGE-100-x", title: "표시", level: 1, source: "me", createdAt: 1 }] } }));
  await sw.evaluate(() => chrome.runtime.onMessage.addListener((m, sender) => { if (m.type === "VIEW") self.__frame = sender.frameId; }));
  const page = ctx.pages()[0];
  await page.goto("https://zeta-ai.io/ko/rooms/drag");
  page.on("console", (m) => { if (/form/i.test(m.text())) console.log("  브라우저:", m.text()); });
  const f = page.frames().find((x) => x.url().includes("pingpong"));
  await page.frameLocator("iframe").locator("#zeta-auto-toc .track").waitFor({ state: "attached" });
  for (let i = 0; i < 12; i++) { await f.evaluate(() => { document.querySelector("[role=log]").scrollTop -= 400; }); await page.waitForTimeout(120); }
  await page.frameLocator("iframe").locator("#zeta-auto-toc .mark").waitFor({ state: "attached" });
  const info = () => f.evaluate(() => {
    const r = document.getElementById("zeta-auto-toc").shadowRoot;
    const b = (s) => { const q = r.querySelector(s).getBoundingClientRect(); return { top: q.top, bottom: q.bottom }; };
    return { thumb: b(".thumb"), mark: b(".mark") };
  });
  const drag = async (name, grabAt, blank) => {
    const a = await info();
    const y = grabAt(a);
    await page.mouse.move(473, y);
    await page.mouse.down();
    await page.mouse.move(473, y - 20, { steps: 4 });
    if (blank) { // 빠르게 움직이면 제타가 새 메시지를 그리기 전에 목록이 잠깐 빌 수 있다
      await f.evaluate(() => { const l = document.querySelector("[role=log]"); l.setAttribute("aria-label", "-"); document.body.append(document.createElement("i")); });
      await page.waitForTimeout(250);
      await f.evaluate(() => document.querySelector("[role=log]").setAttribute("aria-label", "Chat messages"));
    }
    await page.mouse.move(473, y - 80, { steps: 10 });
    await page.waitForTimeout(400);
    const b = await info();
    await page.mouse.up();
    const moved = a.thumb.top - b.thumb.top, ok = Math.abs(moved - 80) < 3;
    if (!ok) bad++;
    console.log(ok ? "통과:" : "실패:", name, `· 마우스 80px, 손잡이 ${moved.toFixed(1)}px`);
  };
  const middle = (a) => (a.thumb.top + a.thumb.bottom) / 2;
  const bottom = async () => { await f.evaluate(() => { document.querySelector("[role=log]").scrollTop = 0; }); await page.waitForTimeout(900); };
  await bottom();
  await drag("손잡이 가운데를 잡고 끌기", middle);
  await f.evaluate(() => { // 손잡이 가운데가 목차 표시와 겹치게 둔다
    const r = document.getElementById("zeta-auto-toc").shadowRoot, l = document.querySelector("[role=log]");
    const m = r.querySelector(".mark").getBoundingClientRect().top, t = r.querySelector(".thumb").getBoundingClientRect();
    l.scrollTop += (m - (t.top + t.bottom) / 2) / (r.querySelector(".track").clientHeight - t.height) * (l.scrollHeight - l.clientHeight);
  });
  await page.waitForTimeout(900);
  await drag("목차 표시와 겹친 손잡이를 잡고 끌기", (a) => a.mark.top + 3);
  await bottom();
  await drag("끄는 도중 메시지 목록이 잠깐 비었을 때", middle, true);
  const pass = (s) => console.log("통과:", s);
  const until = async (fn, what, ms = 8000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error("시간 초과 " + what); await page.waitForTimeout(80); } };
  const toc = (r = "drag") => sw.evaluate(async (k) => (await chrome.storage.local.get(k))[k]?.headings ?? [], `toc:${r}`);

  // 표시를 그냥 누르면 이동하고, 중요 목차는 노란색
  const flashes = (g = f) => g.evaluate(() => { const l = window.__f ?? []; window.__f = []; return l; });
  // 확장이 실행한 배경 효과를 화면에서 읽어 기록한다
  const watch = (g) => g.evaluate(() => { window.__f = []; const seen = new WeakSet(); setInterval(() => { for (const a of document.getAnimations()) if (a.id === "zeta-auto-toc-flash" && !seen.has(a)) { seen.add(a); window.__f.push({ n: Number(a.effect.target.dataset.id.split("-")[2]), color: a.effect.getKeyframes()[0].backgroundColor }); } }, 20); });
  await watch(f);
  await bottom(); await flashes();
  const at = await info();
  await page.mouse.click(473, at.mark.top);
  let got = await until(async () => { const x = await flashes(); return x.length && x; }, "표시 누르기");
  assert.deepEqual(got, [{ n: 100, color: "rgba(255, 209, 102, 0.45)" }]);
  const mid = await f.evaluate(() => { const r = document.querySelector('[data-id="message-MESSAGE-100-x"]').getBoundingClientRect(); return (r.top + r.bottom) / 2 - innerHeight / 2; });
  assert.ok(Math.abs(mid) < 3, `가운데에서 ${mid}`);
  assert.deepEqual(await f.evaluate(() => { const l = document.querySelector("#zeta-auto-toc").shadowRoot.querySelector(".mark.now.big .label"); return l && getComputedStyle(l).backgroundColor; }), "rgb(255, 209, 102)");
  pass("표시를 누르면 화면 가운데로 이동하고 중요 목차는 노란색");
  await page.waitForTimeout(1600); await flashes();

  // 스크롤로 지나칠 때 한 번씩
  await page.mouse.move(200, 400);
  for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, 120); await page.waitForTimeout(60); }
  await page.waitForTimeout(300);
  assert.deepEqual(await flashes(), []); // 도착한 자리에서 벗어날 때는 다시 재생하지 않는다
  for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, -120); await page.waitForTimeout(60); }
  got = await until(async () => { const x = await flashes(); return x.length && x; }, "휠로 지나치기");
  assert.deepEqual(got.map((x) => x.n), [100]);
  pass("휠로 목차를 지나칠 때 배경 효과가 한 번 재생됨");
  await page.waitForTimeout(1600); await bottom(); await page.waitForTimeout(1500); await flashes();
  const b0 = await info();
  await page.mouse.move(473, middle(b0)); await page.mouse.down();
  await page.mouse.move(473, b0.mark.top - 40, { steps: 60 });
  await page.waitForTimeout(300); await page.mouse.up();
  got = await flashes();
  assert.deepEqual(got.map((x) => x.n), [100]);
  pass("손잡이를 끌어 지나칠 때도 배경 효과가 재생됨");

  // 우클릭: 크롬 메뉴가 뜨는 경우
  const rowAt = (g, sel) => g.evaluate((sel) => { const e = [...document.querySelectorAll("[data-index] .chat")].find((c) => { const r = c.getBoundingClientRect(); return r.top > 90 && r.bottom < innerHeight - 120; }); const r = e.getBoundingClientRect(); return { x: r.left + 20, y: r.top + 12, key: e.closest("[data-index]").dataset.key }; }, sel);
  const p1 = await rowAt(f);
  await f.evaluate(({ x, y }) => document.elementFromPoint(x, y).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y })), p1);
  await page.waitForTimeout(100);
  assert.equal(await f.locator("#zeta-auto-toc-add").count(), 0);
  await sw.evaluate(async () => { // 크롬 메뉴의 "이 대화에 목차 추가"를 고른 것과 같은 신호
    const error = await new Promise((r) => chrome.contextMenus.update("add-heading", {}, () => r(chrome.runtime.lastError?.message)));
    if (error) throw new Error(error); // 메뉴가 등록되어 있지 않다
    const tab = (await chrome.tabs.query({})).find((t) => t.url?.includes("zeta-ai.io"));
    chrome.contextMenus.onClicked.dispatch({ menuItemId: "add-heading", frameId: self.__frame }, tab);
  });
  await f.locator("#zeta-auto-toc-add .form").waitFor({ timeout: 3000 });
  await page.screenshot({ path: "docs/screen-add.png", clip: { x: 0, y: 0, width: 480, height: 700 } });
  await f.locator("#zeta-auto-toc-add .ok").click();
  await f.locator("#zeta-auto-toc-add").getByText("제목을 적어 주세요").waitFor({ timeout: 2000 });
  await f.locator("#zeta-auto-toc-add input").fill("우클릭 목차");
  await f.locator("#zeta-auto-toc-add").getByText("중요").click();
  await f.locator("#zeta-auto-toc-add .ok").click();
  let made = await until(async () => (await toc()).find((h) => h.title === "우클릭 목차"), "우클릭 추가");
  assert.equal(made.key, p1.key); assert.equal(made.level, 1);
  await until(async () => !(await f.locator("#zeta-auto-toc-add").count()), "입력창 닫힘");
  pass("우클릭한 바로 그 대화에 목차가 추가됨 (크롬 메뉴)");

  // 우클릭: 제타가 자체 메뉴를 띄우는 경우 + 바깥 화면에 위쪽이 잘린 경우
  await sw.evaluate(() => chrome.storage.local.set({ "toc:cut": { headings: [
    { id: "old", key: "message-MESSAGE-10-x", title: "불러오기 전", level: 2, source: "me", createdAt: 1 }, { id: "last", key: "message-MESSAGE-120-x", title: "맨 끝", level: 2, source: "me", createdAt: 2 }] } }));
  await page.goto("https://zeta-ai.io/ko/rooms/cut");
  const g = page.frames().find((x) => x.url().includes("pingpong"));
  await g.locator("#zeta-auto-toc .more:not([hidden])").waitFor();
  await page.waitForTimeout(900);
  const tag = await g.evaluate(() => { const r = document.getElementById("zeta-auto-toc").shadowRoot.querySelector(".more"), b = r.getBoundingClientRect(); return { text: r.textContent, top: b.top, x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 }; });
  assert.equal(tag.text, "+1");
  assert.ok(tag.top >= 100, `+n 위치 ${tag.top}`); // 위쪽 100px이 잘린 화면
  pass(`위쪽이 잘려도 +n이 보이는 자리에 있음 (${tag.top}px)`);
  const p2 = await rowAt(g);
  await page.mouse.click(p2.x, p2.y - 100, { button: "right" });
  await g.locator("#zeta-auto-toc-add").getByText("목차 추가").click();
  await g.locator("#zeta-auto-toc-add input").fill("제타 메뉴에서");
  await g.locator("#zeta-auto-toc-add input").press("Enter");
  made = await until(async () => (await toc("cut")).find((h) => h.title === "제타 메뉴에서"), "제타 메뉴에서 추가");
  assert.equal(made.key, p2.key); assert.equal(made.level, 2);
  await page.mouse.click(p2.x, p2.y - 100, { button: "right" });
  await g.locator("#zeta-auto-toc-add").getByText("목차 고치기").waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await g.locator("#zeta-auto-toc-add").count(), 0);
  pass("제타 자체 메뉴가 떠도 추가 가능, 이미 있으면 고치기로 바뀜");

  // 맨 아래와 맨 위 대화로 이동
  await watch(g);
  const go = (id) => sw.evaluate(async (id) => { const tab = (await chrome.tabs.query({})).find((t) => t.url?.includes("zeta-ai.io")); return chrome.tabs.sendMessage(tab.id, { type: "FRAME_JUMP", id }); }, id);
  assert.deepEqual(await go("last"), { ok: true });
  assert.equal((await flashes(g)).pop().color, "rgba(160, 130, 255, 0.35)");
  assert.equal(await g.evaluate(() => document.getElementById("zeta-auto-toc").shadowRoot.querySelector(".now").title), "맨 끝");
  // 불러올 수 있는 데까지 올라간 뒤 첫 대화에 목차를 붙인다
  await until(() => g.evaluate(() => { const l = document.querySelector("[role=log]"), first = document.querySelector('[data-key="message-MESSAGE-1-x"][data-index="1"]'); if (first) return true; l.scrollTop -= 1500; return false; }), "맨 위", 15000);
  await sw.evaluate(async () => { const t = (await chrome.storage.local.get("toc:cut"))["toc:cut"]; t.headings.push({ id: "first", key: "message-MESSAGE-1-x", title: "맨 처음", level: 1, source: "me", createdAt: 3 }); await chrome.storage.local.set({ "toc:cut": t }); });
  await go("last");
  assert.deepEqual(await go("first"), { ok: true });
  assert.equal(await g.evaluate(() => document.getElementById("zeta-auto-toc").shadowRoot.querySelector(".now").title), "맨 처음");
  pass("맨 위와 맨 아래 대화로도 오류 없이 이동");
} finally { await ctx.close(); await rm(profile, { recursive: true, force: true }).catch(() => {}); }
if (bad) { console.log(`실패 ${bad}건`); process.exitCode = 1; }
