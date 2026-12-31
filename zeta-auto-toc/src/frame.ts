// 제타 대화창 안에서 실행된다. 메시지 순서를 기억하고, 스크롤바 목차를 그리고, 새 대화를 백그라운드에 넘긴다.
import { adoptLast, anchorOf, centered, indexMap, indexOf, learnChain, learnPitch, placeOf, readingPoint, reconnect, signOf, topFinder } from "./layout";
import type { Chain, LastSeen } from "./layout";
import { chatName, findLog, forgetAliases, GUIDE, headerBottom, OTHER, readLine, readRows, scroller, streamingText } from "./zeta";
import type { ZetaRow } from "./zeta";
import { createRail } from "./rail";
import { createAdder } from "./add";
import { lastTurns, MIN_GAP, SCAN_MAX } from "./turns";
import { chainKey, tocKey } from "./types";
import type { FrameRequest, Heading, HeadingView, Line, Request, Toc, View } from "./types";

const STABLE_MS = 1200; // 글이 이만큼 그대로여야 답변이 끝난 것으로 본다
const STUCK_MS = 6000; // 생성 중 표시가 있어도 글이 이만큼 그대로면 끝난 것으로 본다
const HOLE_MS = 4000; // 읽지 못한 줄을 이만큼 기다린 뒤 건너뛴다

let room: string | null = null;
let toc: Toc = { headings: [] };
let chain: Chain = {};
let lastSeen: LastSeen | undefined; // 새로고침 뒤 마지막 답을 알아보기 위한 기록
let pitch = new Map<string, number>();
let log: HTMLElement | null = null;
let rows: ZetaRow[] = [];
let map = new Map<string, number>();
let rawAt = new Map<string, number>(); // 직전에 그려져 있던 줄의 원래 이름 → 번호
let lastKey: string | null = null; // 가장 최신 메시지
let view: View | null = null;
let seenText = new Map<string, { line: Line; since: number; last: number }>();
let lostSince = 0;
let hole = { index: -1, since: 0 }; // 읽지 못해 기다리는 줄
let writing = { text: "", since: 0 }; // 생성 중인 글과 마지막으로 바뀐 때
let sending = false;
let lastSent: { key: string; text: string } | null = null;
let jumpToken = 0;
let jumping = 0; // 진행 중인 이동의 번호. 0 = 없음
let arrived: { id: string; at: number } | null = null; // 방금 이동해 온 목차와 그때의 스크롤 위치
let clipTop = 0; // 바깥 화면에 가려지지 않고 보이기 시작하는 높이
const sides = new Map<string, number>(); // 목차가 읽는 지점의 위(1)인지 아래(-1)인지, 겹쳤는지(0)
const due = new Map<string, number>(); // 지나쳤지만 아직 그려지지 않아 배경 효과를 기다리는 목차

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const alive = () => Boolean(chrome.runtime?.id);
const send = async (message: Request) => {
  try { return await chrome.runtime.sendMessage(message); } catch { return undefined; }
};
const fromZeta = () => {
  if ([...(location.ancestorOrigins ?? [])].includes("https://zeta-ai.io")) return true;
  return new URLSearchParams(location.hash.slice(1)).get("host") === "https://zeta-ai.io";
};

const rail = createRail({
  scrollTo: (top) => { jumpToken++; if (log) scroller(log).set(top); },
  jump: (id) => void jump(id),
  openPanel: () => void send({ type: "OPEN_PANEL" }),
});

const adder = createAdder();

// ---------- 대화방 바꾸기 ----------

async function enterRoom(next: string | null) {
  room = next;
  toc = { headings: [] };
  chain = {};
  lastSeen = undefined;
  pitch = new Map();
  rows = [];
  map = new Map();
  rawAt = new Map();
  lastKey = null;
  view = null;
  seenText = new Map();
  lostSince = 0;
  hole = { index: -1, since: 0 };
  lastSent = null;
  jumpToken++;
  arrived = null;
  sides.clear();
  due.clear();
  adder.close();
  forgetAliases();
  if (!next) return;
  const saved = await chrome.storage.local.get([tocKey(next), chainKey(next)]);
  if (room !== next) return;
  toc = (saved[tocKey(next)] as Toc) ?? toc;
  const memory = saved[chainKey(next)] as { chain: Chain; last?: LastSeen } | undefined;
  chain = { ...memory?.chain, ...chain };
  lastSeen = memory?.last;
}

// ---------- 화면 읽기 ----------

let saveTimer = 0;
function saveChain() {
  // 목차를 쓰지 않는 방의 기록은 남기지 않는다
  if (!room || (!toc.headings.length && !toc.auto)) return;
  clearTimeout(saveTimer);
  const target = room;
  saveTimer = window.setTimeout(() => {
    if (room === target && alive()) void chrome.storage.local.set({ [chainKey(target)]: { chain, last: lastSeen } });
  }, 400);
}

const lastMessage = () => rows.filter((r) => r.message).pop();

function isGenerating() {
  const text = streamingText();
  if (text === null) { writing = { text: "", since: 0 }; return false; }
  if (text !== writing.text) writing = { text, since: Date.now() };
  return !text || Date.now() - writing.since < STUCK_MS;
}

/** 그려진 메시지를 읽어 순서와 높이를 갱신한다. sameRoom: 방이 바뀌지 않은 것을 확인하고 부를 때 */
function refresh(sameRoom = false): boolean {
  log = findLog();
  if (!log || !room) return false;
  rows = readRows(log);
  if (!rows.length) return false;
  const same = rows.find((r) => r.message && r.raw !== "pending-user-message" && rawAt.has(r.raw));
  // 이름이 그대로인 줄이 하나도 없어도, 같은 방의 맨 아래에 있으면 번호는 밀리지 않는다
  const shift = same ? same.index - rawAt.get(same.raw)! : sameRoom && atBottom() && rawAt.size ? 0 : null;
  const joined = shift !== null && reconnect(rows[0]!, shift, map, chain);
  rawAt = new Map(rows.map((r) => [r.raw, r.index]));
  const newest = lastMessage();
  let changed = learnChain(rows, chain) || joined;
  if (newest && lastSeen && !chain[newest.key]) changed = adoptLast(newest.key, signOf(readLine(newest).text), lastSeen, chain) || changed;
  if (changed) saveChain();
  learnPitch(rows, pitch);
  map = indexMap(rows, chain);
  const last = rows[rows.length - 1]!;
  const known = lastKey === null ? null : indexOf(lastKey, map);
  if (atBottom() || known === null || last.index > known) lastKey = last.key;
  return true;
}

function atBottom() {
  if (!log) return false;
  const s = scroller(log);
  return s.max() - s.get() < 4;
}

/** 번호 → 그 목차가 가리키는 지점 */
function anchorFinder() {
  const lastIndex = Math.max(rows[rows.length - 1]!.index, indexOf(lastKey ?? "", map) ?? 0);
  const topOf = topFinder(rows, map, pitch, log!.scrollHeight, lastIndex);
  return (index: number) => anchorOf(topOf(index), topOf(index + 1) - topOf(index), log!.clientHeight);
}

const stateOf = (h: Heading): HeadingView => {
  const index = indexOf(h.key, map);
  // 첫 메시지까지 모두 이어져 있는데도 없으면 지워진 메시지다
  const complete = map.get(GUIDE) === 0 && lastKey !== null && map.has(lastKey);
  const state = index === null ? (complete ? "missing" : "unloaded") : index < 0 ? "unloaded" : "loaded";
  return { id: h.id, index, state };
};

function draw() {
  if (!log || !rows.length) return rail.hide();
  // 원래 스크롤바는 자리만 남기고 투명하게 해서 손잡이가 두 개로 보이지 않게 한다
  log.style.scrollbarColor = "transparent transparent";
  const s = scroller(log);
  const anchor = anchorFinder();
  const items = toc.headings.map((h) => ({ h, v: stateOf(h) }));
  const marks = items
    .filter(({ v }) => v.state === "loaded")
    .map(({ h, v }) => ({ id: h.id, title: h.title, level: h.level, index: v.index!, at: anchor(v.index!) }))
    .sort((a, b) => a.at - b.at);
  const scrolled = s.get();
  const point = readingPoint(scrolled, log.scrollHeight, log.clientHeight);
  if (arrived && Math.abs(arrived.at - scrolled) > 8) arrived = null;
  // 지금 읽는 구간: 읽는 지점보다 앞에 있는 마지막 목차. 방금 이동해 왔으면 그 목차
  const current = arrived?.id ?? marks.filter((m) => m.at <= point + 1).pop()?.id ?? null;
  passBy(marks, point);
  const hidden = items.filter(({ v }) => v.state === "unloaded")
    .sort((a, b) => (a.v.index ?? -Infinity) - (b.v.index ?? -Infinity) || a.h.createdAt - b.h.createdAt);

  rail.draw({
    box: log.getBoundingClientRect(),
    width: Math.max(14, log.offsetWidth - log.clientWidth), // 원래 스크롤바 자리를 빈틈없이 덮는다
    safeTop: Math.max(64, clipTop + 8, headerBottom() + 8),
    contentHeight: log.scrollHeight,
    viewHeight: log.clientHeight,
    scrolled, marks, current,
    hidden: hidden.map(({ h }) => ({ id: h.id, title: h.title })),
  });
  const next: View = { room: room!, name: chatName(), items: items.map(({ v }) => v), currentId: current };
  if (JSON.stringify(next) !== JSON.stringify(view)) {
    view = next;
    void send({ type: "VIEW", view: next });
  }
}

/** 읽는 지점이 목차를 지나칠 때 그 대화의 배경을 물들인다. */
function passBy(marks: { id: string; level: 1 | 2; index: number; at: number }[], point: number) {
  const now = Date.now();
  for (const m of marks) {
    const side = Math.abs(m.at - point) <= 8 ? 0 : Math.sign(point - m.at);
    const before = sides.get(m.id);
    sides.set(m.id, side);
    // 처음 본 목차, 클릭해서 이동하는 중에 스친 목차, 막 벗어나는 목차는 건너뛴다
    if (before !== undefined && before !== 0 && side !== before && !jumping) due.set(m.id, now);
    const since = due.get(m.id);
    if (since === undefined) continue;
    const row = rows.find((r) => r.index === m.index);
    if (row) flash(row.el, m.level);
    if (row || now - since > 400) due.delete(m.id);
  }
}

// ---------- 새 대화 모으기 (자동 목차가 켜져 있을 때만) ----------

/** 화면에 있는 글을 기억해 둔다. 긴 답변이 오면 바로 앞 메시지가 화면 밖으로 밀려나 지워지기 때문이다. */
function observe() {
  const now = Date.now();
  for (const row of rows) {
    if (!row.message) continue;
    const line = readLine(row);
    const seen = seenText.get(row.key);
    if (seen && seen.line.text === line.text) seen.last = now;
    else seenText.set(row.key, { line, since: now, last: now });
  }
}

/** 다 쓰인 글이면 돌려준다. 내 메시지는 보낸 순간 완성이고, 답변은 한동안 바뀌지 않아야 완성이다. */
function settled(key: string) {
  const seen = seenText.get(key);
  if (!seen) return null;
  return seen.line.role === "me" || seen.last - seen.since >= STABLE_MS ? seen.line : null;
}

async function collect() {
  const auto = toc.auto;
  if (!room || !auto?.on) return;
  observe();
  if (sending || isGenerating()) return;
  const tailIndex = placeOf(auto.tail, map, chain);
  const last = lastMessage();
  if (!last) return;

  // 다른 기기에서 대화했거나 메시지가 지워져 이어지지 않으면, 읽지 않고 지금부터 다시 센다.
  if (tailIndex === null || (atBottom() && tailIndex > last.index)) {
    if (!atBottom() || last.pending) { lostSince = 0; return; }
    lostSince ||= Date.now();
    if (Date.now() - lostSince < 2 * STABLE_MS) return;
    lostSince = 0;
    await deliver({ type: "REBASE", room, from: auto.tail, tail: last.key });
    return;
  }
  lostSince = 0;

  // 번호 → 메시지 이름. 지금 그려진 것이 우선이고, 화면 밖으로 나간 것은 기억에서 찾는다.
  const names = new Map<number, string>();
  for (const key of seenText.keys()) {
    const index = indexOf(key, map);
    if (index !== null && index > tailIndex) names.set(index, key);
    else if (index !== null && key !== lastSent?.key) seenText.delete(key);
  }
  for (const row of rows) if (row.index > tailIndex) names.set(row.index, row.key);

  const lines: Line[] = [];
  let tail = "";
  for (let i = tailIndex + 1; i <= last.index; i++) {
    const key = names.get(i);
    if (key?.startsWith(OTHER)) continue;
    if (!key) {
      // 끝내 읽지 못한 줄 하나 때문에 턴 세기가 멈추지 않게 한다
      if (hole.index !== i) hole = { index: i, since: Date.now() };
      if (Date.now() - hole.since > HOLE_MS) continue;
      break;
    }
    const line = key && !(i === last.index && last.pending) ? settled(key) : null;
    if (!line) break;
    if (line.text) lines.push(line);
    tail = key!;
  }
  if (tail) {
    const end = lines[lines.length - 1];
    if (end) lastSent = { key: end.key, text: end.text };
    await deliver({ type: "APPEND", room, from: auto.tail, tail, lines });
    return;
  }
  // 방금 받은 답을 다시 생성했으면 바뀐 글로 고친다
  const again = lastSent && rows.find((r) => r.key === lastSent!.key);
  if (again && lastSent) {
    const line = settled(again.key);
    if (line?.text && line.text !== lastSent.text) {
      lastSent.text = line.text;
      await deliver({ type: "RETEXT", room, line });
    }
  }
}

/** 마지막 답의 지문을 남긴다. */
function rememberLast() {
  const last = lastMessage();
  if (!last || last.pending || !atBottom() || isGenerating() || !indexOf(last.key, map)) return;
  const sign = signOf(readLine(last).text);
  if (!sign || (lastSeen?.key === last.key && lastSeen.sign === sign)) return;
  lastSeen = { key: last.key, sign };
  saveChain();
}

async function deliver(message: Request) {
  sending = true;
  const target = room;
  try {
    const reply = await send(message);
    if (reply?.toc && room === target) toc = reply.toc as Toc;
  } finally {
    sending = false;
  }
}

// ---------- 이동 ----------

async function jump(id: string): Promise<{ ok: boolean; error?: string }> {
  const token = ++jumpToken;
  const heading = toc.headings.find((h) => h.id === id);
  if (!heading) return { ok: false, error: "목차를 찾지 못했어요." };
  jumping = token;
  try {
    return await travel(token, heading);
  } finally {
    if (jumping === token) jumping = 0;
  }
}

async function travel(token: number, heading: Heading): Promise<{ ok: boolean; error?: string }> {
  let stuck = 0;
  let steady = 0;
  let sign = "";
  for (let step = 0; step < 150; step++) {
    if (token !== jumpToken) return { ok: false }; // 사용자가 직접 움직이면 멈춘다
    if (!refresh() || !log) return { ok: false, error: "대화창을 찾지 못했어요." };
    const s = scroller(log);
    const index = indexOf(heading.key, map);
    const row = rows.find((r) => r.index === index);
    if (row) {
      const goal = centered(anchorFinder()(row.index), log.scrollHeight, log.clientHeight);
      // 도착 직후 주변 메시지의 실제 높이가 정해지며 밀릴 수 있어, 세 번 연속 제자리일 때 끝낸다
      if (Math.abs(s.get() - goal) >= 2) { steady = 0; s.set(goal); }
      else if (++steady >= 3) {
        arrived = { id: heading.id, at: s.get() };
        draw();
        flash(row.el, heading.level);
        return { ok: true };
      }
      await wait(70);
    } else if (index !== null && index >= 0) {
      s.set(centered(anchorFinder()(index), log.scrollHeight, log.clientHeight));
      await wait(100);
    } else {
      // 아직 불러오지 않은 대화: 맨 위로 올려 제타가 이전 대화를 불러오게 한다
      s.set(0);
      await wait(300);
      const now = `${log.scrollHeight}|${rows[0]!.key}`;
      stuck = now === sign ? stuck + 1 : 0;
      sign = now;
      if (stuck >= 8) return { ok: false, error: "이 목차의 대화를 찾지 못했어요. 메시지가 지워졌을 수 있어요." };
    }
  }
  return { ok: false, error: "대화가 너무 길어 중간에 멈췄어요. 한 번 더 눌러 주세요." };
}

const FLASH = "zeta-auto-toc-flash";
function flash(el: HTMLElement, level: 1 | 2) {
  if (el.getAnimations().some((a) => a.id === FLASH && a.playState === "running")) return;
  const backgroundColor = level === 1 ? "rgba(255,209,102,.45)" : "rgba(160,130,255,.35)";
  el.animate([{ backgroundColor }, { backgroundColor: "transparent" }], { duration: 1400, id: FLASH });
}

// ---------- 우클릭으로 추가 ----------

let picked: { key: string; x: number; y: number } | null = null;

function onContextMenu(e: MouseEvent) {
  picked = null;
  adder.close();
  if (!room || !log || !(e.target instanceof Element) || !log.contains(e.target) || !refresh()) return;
  const el = e.target.closest("[data-index][data-key]");
  const row = rows.find((r) => r.el === el);
  if (!row || !row.message || row.key === GUIDE) return;
  const here = picked = { key: row.key, x: e.clientX, y: e.clientY };
  // 제타가 자체 메뉴를 띄우면 크롬 메뉴가 나오지 않는다. 그때는 직접 만든 버튼을 보여 준다.
  setTimeout(() => {
    if (e.defaultPrevented && picked === here) adder.offer(here.x, here.y, Boolean(headingAt(here.key)), addHere);
  });
}

const headingAt = (key: string) => {
  const index = indexOf(key, map);
  return toc.headings.find((h) => h.key === key || (index !== null && indexOf(h.key, map) === index));
};

function addHere() {
  if (!picked || !room) return;
  const { key, x, y } = picked;
  const target = room;
  const old = headingAt(key); // 이미 목차가 있는 대화면 새로 만들지 않고 고친다
  adder.form(x, y, { title: old?.title ?? "", level: old?.level ?? 2, editing: Boolean(old) }, async (title, level) => {
    const heading: Heading = old ? { ...old, title, level } : { id: crypto.randomUUID(), key, title, level, source: "me", createdAt: Date.now() };
    const reply = await send({ type: "PUT_HEADING", room: target, heading });
    if (!reply?.toc) return false;
    const row = rows.find((r) => r.key === key);
    if (row) flash(row.el, level);
    return true;
  });
}

/** 자동 목차 켜기: 지금 가장 최신인 메시지를 찾아 "여기까지는 읽지 않음"으로 정한다. */
async function startAuto(): Promise<{ ok: boolean; error?: string }> {
  if (!room || !refresh() || !log) return { ok: false, error: "제타 대화방을 열어 주세요." };
  const target = room;
  const s = scroller(log);
  const back = s.max() - s.get();
  if (back >= 4) {
    s.set(s.max());
    await wait(300);
  }
  if (room !== target || !refresh() || !log) return { ok: false, error: "대화방이 바뀌었어요. 다시 켜 주세요." };
  const last = lastMessage();
  const ready = last && atBottom() && !last.pending && !isGenerating();
  if (ready) await deliver({ type: "START_AUTO", room, tail: last.key });
  if (back >= 4) scroller(log).set(scroller(log).max() - back);
  saveChain();
  return ready ? { ok: true } : { ok: false, error: "답변이 끝난 뒤에 켜 주세요." };
}

// ---------- 최근 대화를 지금 바로 검사하기 ----------

/** 맨 아래에서 위로 올라가며 최근 count 턴을 읽는다. 화면에 없던 대화는 스크롤해서 불러온다. */
async function readRecent(count: number, token: number): Promise<Line[] | string> {
  const got = new Map<string, Line | null>(); // null = 대화가 아닌 줄
  const skip = new Set<number>();
  let stuck = 0;
  let sign = "";
  scroller(log!).set(scroller(log!).max());
  await wait(200);
  for (let step = 0; step < 600; step++) {
    if (token !== jumpToken) return "직접 움직여서 멈췄어요. 찾는 동안에는 스크롤하지 말아 주세요.";
    if (!refresh() || !log) return "대화창을 찾지 못했어요.";
    if (isGenerating()) return "답변이 끝난 뒤에 눌러 주세요.";
    for (const r of rows) got.set(r.key, r.message && r.key !== GUIDE ? readLine(r) : null);

    // 가장 최신 메시지부터 끊기지 않고 읽은 곳까지 거슬러 올라간다
    const at = new Map<number, Line | null>();
    for (const [key, line] of got) { const i = indexOf(key, map); if (i !== null && (line || !at.has(i))) at.set(i, line); }
    const lines: Line[] = [];
    let bots = 0;
    let i = Math.max(...at.keys());
    for (; bots <= count && (at.has(i) || skip.has(i)); i--) {
      const line = at.get(i);
      if (!line?.text) continue;
      lines.unshift(line);
      if (line.role === "bot") bots++;
    }
    if (bots > count || at.get(i + 1) === null && got.has(GUIDE) && indexOf(GUIDE, map) === i + 1) return lines;

    const now = `${log.scrollHeight}|${rows[0]!.key}|${i}`;
    stuck = now === sign ? stuck + 1 : 0;
    sign = now;
    if (i < 0) {
      if (stuck >= 8) return lines; // 더 불러올 옛 대화가 없다
      scroller(log).set(0);
      await wait(300);
    } else {
      if (stuck >= 15) skip.add(i); // 읽을 수 없는 줄
      scroller(log).set(centered(anchorFinder()(i), log.scrollHeight, log.clientHeight));
      await wait(80);
    }
  }
  return "대화가 너무 길어 중간에 멈췄어요. 턴 수를 줄여 주세요.";
}

async function scanRecent(turns: number): Promise<{ ok: boolean; error?: string; added?: string[]; near?: number; turns?: number }> {
  if (!Number.isInteger(turns) || turns < 1 || turns > SCAN_MAX) return { ok: false, error: `1부터 ${SCAN_MAX}까지 넣어 주세요.` };
  if (!room || !refresh() || !log) return { ok: false, error: "제타 대화방을 열어 주세요." };
  if (isGenerating()) return { ok: false, error: "답변이 끝난 뒤에 눌러 주세요." };
  const target = room;
  const back = scroller(log).max() - scroller(log).get();
  const token = ++jumpToken;
  jumping = token; // 읽으러 다니는 동안에는 배경 효과를 재생하지 않는다
  let read: Line[] | string;
  let taken: number[] = [];
  let lines: ReturnType<typeof lastTurns> = [];
  try {
    // 바로 앞에 있는 목차와의 간격도 재야 해서 몇 턴 더 읽는다. 더 읽은 글은 AI에게 보내지 않는다
    read = await readRecent(turns + MIN_GAP, token);
    if (typeof read !== "string") {
      const wide = lastTurns(read, turns + MIN_GAP);
      const extra = Math.max(0, (wide[wide.length - 1]?.turn ?? 0) - turns);
      const places = new Map(wide.map((l) => [indexOf(l.key, map), l.turn - extra]));
      taken = toc.headings.map((h) => places.get(indexOf(h.key, map))).filter((t): t is number => t !== undefined);
      lines = wide.filter((l) => l.turn > extra).map((l) => ({ ...l, turn: l.turn - extra }));
    }
  } finally {
    if (jumping === token) jumping = 0;
  }
  if (token === jumpToken && log) scroller(log).set(scroller(log).max() - back); // 보던 자리로 돌아간다
  if (typeof read === "string") return { ok: false, error: read };
  if (room !== target) return { ok: false, error: "대화방이 바뀌어서 멈췄어요." };
  if (!lines.length) return { ok: false, error: "검사할 대화가 없어요." };
  const reply = await send({ type: "SCAN", room: target, lines, taken });
  return reply ? { ...reply, turns: lines[lines.length - 1]!.turn } : { ok: false, error: "확장 프로그램과 연결이 끊겼어요. 제타 페이지를 새로고침해 주세요." };
}

/** 대화 내용 없이 화면 구조와 턴 세기 상태만 모은다. */
function debugInfo() {
  refresh();
  const auto = toc.auto;
  return {
    version: chrome.runtime.getManifest().version, connected: Boolean(room && log),
    auto: auto && { on: auto.on, waiting: auto.waiting, tail: auto.tail.replace(/[\w]{6,}/g, "…"), tailIndex: placeOf(auto.tail, map, chain) },
    atBottom: atBottom(), generating: isGenerating(), streamingMark: streamingText() !== null, sending, hole: hole.index, lostFor: lostSince && Date.now() - lostSince,
    rows: rows.slice(-8).map((r) => {
      const line = readLine(r);
      return { index: r.index, kind: (r.el.dataset.key ?? "(없음)").replace(/[-\d].*/, ""), message: r.message, pending: r.pending, role: line.role, length: line.text.length, done: Boolean(settled(r.key)) };
    }),
  };
}

// ---------- 연결 ----------

let scanning = false;
let lastScan = 0;
async function scan() {
  if (scanning || !alive()) return;
  scanning = true;
  lastScan = Date.now();
  try {
    log = findLog();
    if (!log) { rail.hide(); return; }
    const fresh = readRows(log);
    const overlap = fresh.some((r) => map.has(r.key));
    if (!room || !overlap) {
      // 겹치는 메시지가 없으면 방이 바뀐 것일 수 있어, 섞이지 않게 먼저 확인한다
      const now = (await send({ type: "GET_ROOM" }))?.room ?? null;
      if (now !== room) await enterRoom(now);
    }
    if (refresh(true)) {
      draw();
      isGenerating(); // 글이 마지막으로 바뀐 때를 계속 기록한다
      rememberLast();
      await collect();
    } else rail.hide();
  } finally {
    scanning = false;
  }
}

function start() {
  let timer = 0;
  const soon = () => {
    if (Date.now() - lastScan > 300) return void scan(); // 긴 답에 밀려 사라지기 전에 내 메시지를 바로 읽는다
    if (!timer) timer = window.setTimeout(() => { timer = 0; void scan(); }, 80);
  };
  new MutationObserver(soon).observe(document.body, { childList: true, subtree: true, characterData: true });
  let frame = 0;
  document.addEventListener("scroll", (e) => {
    if (e.target !== log || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (refresh()) { draw(); rail.wake(); }
    });
  }, true);
  for (const type of ["wheel", "touchstart"]) document.addEventListener(type, () => { jumpToken++; }, { passive: true, capture: true });
  document.addEventListener("contextmenu", onContextMenu, true);
  // 바깥 화면에 잘린 부분은 여기서 직접 알 수 없어, 실제로 보이는 영역을 브라우저에 물어본다
  const visible = new IntersectionObserver((entries) => {
    const seen = entries[entries.length - 1];
    if (seen?.isIntersecting) { clipTop = seen.intersectionRect.top; soon(); }
  }, { threshold: Array.from({ length: 21 }, (_, i) => i / 20) });
  visible.observe(document.documentElement);
  window.addEventListener("resize", soon);
  const tick = setInterval(() => { if (alive()) void scan(); else { clearInterval(tick); rail.hide(); if (log) log.style.scrollbarColor = ""; } }, 700);

  chrome.storage.onChanged.addListener((changes, area) => {
    const change = room && area === "local" ? changes[tocKey(room)] : undefined;
    if (!change) return;
    toc = (change.newValue as Toc) ?? { headings: [] };
    saveChain();
    if (refresh()) draw();
  });

  chrome.runtime.onMessage.addListener((message: FrameRequest | { type: "ROOM"; room: string | null }, _sender, reply) => {
    switch (message.type) {
      case "ROOM":
        if (message.room !== room) void enterRoom(message.room).then(soon);
        return false;
      case "FRAME_VIEW": reply({ view }); return false;
      case "FRAME_DEBUG": reply(debugInfo()); return false;
      case "FRAME_ADD_HERE": addHere(); return false;
      case "FRAME_START_AUTO": void startAuto().then(reply); return true;
      case "FRAME_SCAN": void scanRecent(message.turns).then(reply); return true;
      case "FRAME_JUMP": void jump(message.id).then(reply); return true;
      case "FRAME_ANCHOR": {
        // 지금 화면 가운데에 있는 메시지. 맨 위나 맨 아래까지 갔으면 첫 메시지나 마지막 메시지
        const ok = refresh() && log;
        const point = ok ? readingPoint(scroller(log!).get(), log!.scrollHeight, log!.clientHeight) : 0;
        const able = ok ? rows.filter((r) => r.message && r.key !== GUIDE && !r.pending) : [];
        const row = able.find((r) => r.top + r.height > point) ?? able[able.length - 1];
        if (row) flash(row.el, 2); // 어느 대화에 붙는지 보여 준다
        reply(row ? { key: row.key, text: readLine(row).text.slice(0, 40) } : {});
        return false;
      }
    }
  });
  void scan();
}

if (fromZeta()) start();
