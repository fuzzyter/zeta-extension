// 까다로운 상황에서도 턴이 제대로 줄어드는지 확인한다. 상황마다 창을 따로 띄워 동시에 돌린다. AI는 부르지 않는다.
import { chromium } from "playwright-core";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
const html = await readFile("test/mock-chat.html", "utf8");
const state = Array.from({ length: 31 }, (_, i) => i ? { id: `message-MESSAGE-${i}-x`, role: i % 2 ? "bot" : "me", text: `옛날 ${i}번. ${"이야기. ".repeat(i * 3 % 40)}` } : { id: "first-guide", role: "guide", text: "" });
const names = { plain: "보통", footer: "목록 끝에 메시지가 아닌 줄이 있음", hole: "이름 없는 줄이 끼어듦", stuck: "생성 중 표시가 안 사라짐", rekey: "앞 답의 이름이 바뀜", late: "내 말의 이름이 늦게 바뀜" };
const profile = await mkdtemp(join(tmpdir(), "zeta-turns-"));
const ext = resolve(".test-build/ext");
const ctx = await chromium.launchPersistentContext(profile, { channel: "msedge", headless: false, viewport: null, ignoreDefaultArgs: ["--disable-extensions"],
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, "--window-position=-2400,0", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"] });
let bad = 0;
try {
  await ctx.route("https://zeta-ai.io/**", (r) => r.fulfill({ contentType: "text/html", body: `<!doctype html><body style="margin:0"><iframe sandbox="allow-scripts allow-same-origin" style="border:0;width:480px;height:700px" src="https://frame.pingpong.ai/v2/index.html#host=https%3A%2F%2Fzeta-ai.io&opt=${r.request().url().split("/").pop()}"></iframe>` }));
  await ctx.route("https://frame.pingpong.ai/**", (r) => r.request().url().endsWith("/api/state") ? r.fulfill({ json: state }) : r.request().url().endsWith("/api/save") ? r.fulfill({ json: {} }) : r.fulfill({ contentType: "text/html", body: html }));
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker", { timeout: 15000 }));
  const results = await Promise.all(Object.keys(names).filter((k) => !process.env.ONLY || process.env.ONLY.split(",").includes(k)).map(async (opt) => {
    const page = await ctx.newPage();
    await page.goto(`https://zeta-ai.io/ko/rooms/${opt}`);
    await page.frameLocator("iframe").locator("#zeta-auto-toc .track").waitFor({ state: "attached" });
    await page.waitForTimeout(1000);
    const f = page.frames().find((x) => x.url().includes("pingpong"));
    const on = await sw.evaluate(async (opt) => { const t = (await chrome.tabs.query({})).find((t) => t.url?.endsWith(`/rooms/${opt}`)); return chrome.tabs.sendMessage(t.id, { type: "FRAME_START_AUTO" }); }, opt);
    const seen = [];
    const get = () => sw.evaluate(async (k) => { const s = await chrome.storage.local.get(null); return { n: s[`toc:${k}`]?.auto?.waiting, text: JSON.stringify(s[`buf:${k}`] ?? "") }; }, opt);
    let last;
    for (let i = 1; i <= 4; i++) {
      await f.evaluate((i) => window.turn(`새말${i}끝`, `새답${i}끝 ${"말을 이었다. ".repeat(i === 3 ? 200 : 10)}`), i);
      await page.waitForTimeout(opt === "stuck" ? 9500 : 6000);
      last = await get(); seen.push(last.n);
      if (process.env.ONLY) console.log(i, JSON.stringify(await sw.evaluate(async (opt) => {
        const t = (await chrome.tabs.query({})).find((t) => t.url?.endsWith(`/rooms/${opt}`)), s = await chrome.storage.local.get(null);
        return { d: await chrome.tabs.sendMessage(t.id, { type: "FRAME_DEBUG" }), tail: s[`toc:${opt}`].auto.tail, buf: s[`buf:${opt}`].items.map((x) => [x.key, x.role, x.turn, x.text.length]), chain: Object.entries(s[`chain:${opt}`]?.chain ?? {}).slice(-9) };
      }, opt)));
    }
    const all = [1, 2, 3, 4].every((n) => last.text.includes(`새말${n}끝`) && last.text.includes(`새답${n}끝`));
    return { opt, on, seen, all, ok: seen.join() === "1,2,3,4" && all && !last.text.includes("옛날") };
  }));
  for (const r of results) { if (!r.ok) bad++; console.log(r.ok ? "통과:" : "실패:", names[r.opt], "· 턴마다 쌓인 수", r.seen.join(" → "), r.all ? "" : "· 빠진 글 있음", r.on.ok ? "" : JSON.stringify(r.on)); }
} finally { await ctx.close(); await rm(profile, { recursive: true, force: true }).catch(() => {}); }
if (bad) process.exitCode = 1;
