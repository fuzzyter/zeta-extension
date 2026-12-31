import test from "node:test";
import assert from "node:assert/strict";
import { adoptLast, afterKey, anchorOf, centered, readingPoint, indexMap, indexOf, learnChain, learnPitch, placeOf, reconnect, signOf, topFinder, toTrack } from "../src/layout";
import type { Chain, Row } from "../src/layout";
import { addLines, emptyBuffer, farEnough, finished, lastTurns, pickApart, isDue, markChecked, windowOf } from "../src/turns";
import { checkAnswer, Declined, explain, readError, readReply } from "../src/ai";

const chainOf = (n: number): Chain => Object.fromEntries(Array.from({ length: n - 1 }, (_, i) => [`m${i + 1}`, `m${i}`]));

test("그려지지 않은 앞뒤 메시지의 번호를 순서 기록으로 찾는다", () => {
  const map = indexMap([{ index: 5, key: "m50" }, { index: 6, key: "m51" }], chainOf(60));
  assert.equal(indexOf("m45", map), 0);
  assert.equal(indexOf("m40", map), -5); // 아직 불러오지 않음
  assert.equal(indexOf("m59", map), 14);
  assert.equal(indexOf("모름", map), null);
  assert.equal(indexOf(afterKey("m51"), map), 7);
});

test("임시 이름으로 붙인 목차가 새로고침 뒤에도 같은 메시지를 가리킨다", () => {
  const map = indexMap([{ index: 0, key: "a" }, { index: 1, key: "b" }], { b: "a", [afterKey("a")]: "a" });
  assert.equal(indexOf(afterKey("a"), map), 1);
});

test("한 번 그려진 메시지의 위치는 실제 좌표와 같다", () => {
  const heights = Array.from({ length: 40 }, (_, i) => 40 + ((i * 37) % 200));
  const tops = heights.map((_, i) => heights.slice(0, i).reduce((a, b) => a + b, 0));
  const total = tops[39]! + heights[39]!;
  const slice = (a: number, b: number): Row[] => heights.slice(a, b).map((height, i) => ({ index: a + i, key: `m${a + i}`, top: tops[a + i]!, height }));
  const pitch = new Map<string, number>();
  for (let i = 0; i < 40; i += 8) learnPitch(slice(i, Math.min(40, i + 9)), pitch);
  const rows = slice(18, 24);
  const top = topFinder(rows, indexMap(rows, chainOf(40)), pitch, total, 39);
  tops.forEach((t, i) => assert.ok(Math.abs(top(i) - t) < 0.01, `${i}`));
});

test("메시지가 화면 가운데에 오면 손잡이 가운데와 표시가 겹친다", () => {
  const [content, view, track, thumb] = [10_000, 800, 700, 56];
  for (const at of [400, 1234, 9600]) {
    const scrolled = centered(at, content, view);
    assert.ok(Math.abs(toTrack(at, content, view, track, thumb) - ((scrolled / (content - view)) * (track - thumb) + thumb / 2)) < 1e-9);
  }
  assert.equal(toTrack(0, content, view, track, thumb), 0);
  assert.equal(toTrack(content, content, view, track, thumb), track);
});

test("맨 위와 맨 아래 대화는 갈 수 있는 데까지만 간다", () => {
  assert.equal(centered(50, 10_000, 800), 0);
  assert.equal(centered(9990, 10_000, 800), 9200);
  assert.equal(centered(100, 500, 800), 0); // 대화가 화면보다 짧다
  assert.equal(anchorOf(1000, 3000, 800) - 400, 1000); // 화면보다 긴 메시지는 시작 부분부터 보인다
});

test("읽는 지점은 처음부터 끝까지 끊기지 않고 지나간다", () => {
  for (const content of [900, 1500, 10_000]) {
    const max = content - 800;
    assert.equal(readingPoint(0, content, 800), 0);
    assert.equal(readingPoint(max, content, 800), content);
    for (let s = 1; s <= max; s++) {
      const step = readingPoint(s, content, 800) - readingPoint(s - 1, content, 800);
      assert.ok(step > 0 && step < 10, `${content} / ${s}: ${step}`);
    }
  }
});

const turn = (n: number) => [{ key: `u${n}`, role: "me" as const, text: "나" }, { key: `b${n}`, role: "bot" as const, text: "답" }];

test("10턴이 차야 확인하고, 다음 확인에는 앞 3턴을 겹쳐 본다", () => {
  const buf = emptyBuffer(1);
  for (let i = 1; i <= 9; i++) addLines(buf, turn(i));
  assert.equal(isDue(buf), false);
  addLines(buf, turn(10).slice(0, 1));
  assert.equal(isDue(buf), false); // 답이 아직 안 왔다
  addLines(buf, turn(10));
  assert.equal(isDue(buf), true);
  assert.equal(windowOf(buf).length, 20);
  markChecked(buf, finished(buf));
  for (let i = 11; i <= 20; i++) addLines(buf, turn(i));
  assert.equal(isDue(buf), true);
  assert.equal(windowOf(buf)[0]!.key, "u8");
});

test("목차 사이 최소 간격", () => {
  const buf = { ...emptyBuffer(1), lastHeading: 8 };
  assert.equal(farEnough(buf, 12), false);
  assert.equal(farEnough(buf, 13), true);
});

test("AI가 없는 번호를 말하면 목차를 만들지 않는다", () => {
  const a = { changed: true, start: 3, level: "chapter", title: " 첫  다툼 " };
  assert.deepEqual(checkAnswer(a, 5), { start: 3, level: 1, title: "첫 다툼" });
  assert.equal(checkAnswer({ ...a, start: 9 }, 5), null);
  assert.equal(checkAnswer({ ...a, changed: false }, 5), null);
});

test("새로고침으로 이름이 바뀐 답도 앞 대화와 이어진다", () => {
  const chain: Chain = { u8: "b7", [afterKey("u8")]: "u8", u9: afterKey("u8") };
  learnChain([{ index: 5, key: "진짜8" }, { index: 6, key: "u9" }], chain);
  assert.equal(indexOf("b7", indexMap([{ index: 5, key: "진짜8" }], chain)), 3);
});

test("마지막 답 하나만 보여도 같은 글이면 앞 대화와 이어진다", () => {
  const chain: Chain = { u9: "b8", [afterKey("u9")]: "u9" };
  const saved = { key: afterKey("u9"), sign: signOf("긴 답변") };
  assert.equal(adoptLast("다른글", signOf("다른 글"), saved, { ...chain }), false);
  assert.equal(adoptLast("진짜9", signOf("긴 답변"), saved, chain), true);
  assert.equal(indexOf("b8", indexMap([{ index: 9, key: "진짜9" }], chain)), 7);
});

test("제미나이 응답에서 생각 과정은 빼고 답만 읽는다", () => {
  const steps = [{ type: "thought", summary: [{ type: "text", text: "생각" }] }, { type: "model_output", content: [{ type: "text", text: "답" }] }];
  assert.equal(readReply({ status: "completed", steps }), "답");
  assert.throws(() => readReply({ status: "incomplete", steps }));
  assert.throws(() => readReply(null));
});

test("오류 이유를 알맞게 안내한다", () => {
  const invalid = { error: { code: 400, status: "INVALID_ARGUMENT", details: [{ "@type": "ErrorInfo", reason: "API_KEY_INVALID" }] } };
  assert.match(explain(readError(400, invalid)), /키가 올바르지/);
  assert.match(explain(readError(400, [invalid])), /키가 올바르지/); // 실제 서버는 배열로 감싸 보내기도 한다
  assert.match(explain(readError(429, { error: { code: "quota_exceeded" } })), /오늘 쓸 수 있는/);
  assert.match(explain(readError(429, { error: { code: 429, status: "RESOURCE_EXHAUSTED" } })), /요청이 너무/);
  assert.ok(readError(400, { error: { code: "safety" } }) instanceof Declined);
  assert.match(explain(readError(503, null)), /바빠요/);
});

test("내 메시지를 못 읽었거나 답이 연달아 와도 답마다 한 턴으로 센다", () => {
  const buf = emptyBuffer(1);
  addLines(buf, [{ key: "b1", role: "bot", text: "답" }, { key: "b2", role: "bot", text: "답" }]);
  assert.equal(finished(buf), 2);
  addLines(buf, turn(3));
  assert.equal(finished(buf), 3);
  addLines(buf, [{ key: "u4", role: "me", text: "나" }, { key: "u5", role: "me", text: "나" }]);
  assert.equal(finished(buf), 3);
});

test("긴 답에 밀려난 뒤 내 메시지의 이름이 바뀌어도 앞 대화와 이어진다", () => {
  const chain: Chain = { b2: "u2", [afterKey("b2")]: "b2", [afterKey(afterKey("b2"))]: afterKey("b2") };
  const known = indexMap([{ index: 5, key: afterKey("b2") }, { index: 6, key: afterKey(afterKey("b2")) }], chain);
  const rows = [{ index: 5, key: "u3" }, { index: 6, key: afterKey("u3") }];
  assert.equal(placeOf("b2", indexMap(rows, chain), chain), null); // 끊긴 상태
  assert.equal(reconnect(rows[0]!, 0, known, chain), true);
  assert.equal(placeOf("b2", indexMap(rows, chain), chain), 4);
});

test("최근 N턴만 고르고, 답이 없는 마지막 말은 뺀다", () => {
  const lines = [1, 2, 3, 4].flatMap(turn);
  const got = lastTurns([...lines, { key: "u5", role: "me", text: "나" }], 2);
  assert.deepEqual(got.map((l) => [l.key, l.turn]), [["u3", 1], ["b3", 1], ["u4", 2], ["b4", 2]]);
  assert.equal(lastTurns(lines, 50).length, 8);
  assert.equal(lastTurns([], 5).length, 0);
});

test("여러 개를 찾아도 기존 목차와 서로 5턴 이상 떨어진 것만 남긴다", () => {
  const f = (at: number, level: 1 | 2) => ({ turn: at, level });
  assert.deepEqual(pickApart([f(3, 2), f(8, 2), f(20, 2), f(22, 1), f(30, 2)], [0, 34]).map((x) => x.turn), [8, 22]);
});
