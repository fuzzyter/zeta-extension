// 메시지의 순서와 위치를 계산하는 순수 함수들. 화면(DOM)을 건드리지 않아 따로 시험할 수 있다.
//
// 제타 대화창은 화면 근처의 메시지만 그린다. 그래서 두 가지를 기억해 둔다.
//  1) chain: "이 메시지의 바로 앞 메시지는 무엇인가" → 그려지지 않은 메시지의 순서를 알아낸다.
//  2) pitch: 한 번이라도 그려진 메시지의 실제 높이 → 그려지지 않은 메시지의 위치를 알아낸다.

export type Chain = Record<string, string>;
export interface Row { index: number; key: string; top: number; height: number }

const AFTER = "after:";
/** 저장 전이라 임시 이름만 있는 메시지는 "앞 메시지의 다음"으로 부른다. 새로고침해도 같은 자리를 가리킨다. */
export const afterKey = (previous: string) => AFTER + previous;

export const previousOf = (key: string, chain: Chain) => chain[key] ?? (key.startsWith(AFTER) ? key.slice(AFTER.length) : undefined);

/** 나란히 그려진 메시지의 순서를 기억한다. 바뀐 것이 있으면 true. */
export function learnChain(rows: Pick<Row, "index" | "key">[], chain: Chain): boolean {
  let changed = false;
  rows.forEach((r, i) => {
    const before = rows[i - 1];
    if (!before || before.index !== r.index - 1) return;
    const old = chain[r.key];
    if (old === before.key) return;
    // 임시 이름이던 답이 새로고침 뒤 진짜 이름을 얻었다. 임시 이름이 알던 앞 메시지를 물려준다.
    if (old?.startsWith(AFTER) && !chain[before.key]) {
      const older = previousOf(old, chain);
      if (older && older !== before.key) chain[before.key] = older;
    }
    chain[r.key] = before.key;
    changed = true;
  });
  return changed;
}

/**
 * 맨 앞에 그려진 메시지의 이름이 바뀌어 앞 대화와 끊겼을 때, 직전에 알던 순서로 다시 잇는다.
 * 답이 길면 앞 메시지가 화면 밖으로 밀려난 뒤에 내 메시지의 임시 이름이 진짜 이름으로 바뀌어 이런 일이 생긴다.
 * shift: 그사이 옛 대화를 더 불러와 번호가 밀린 만큼.
 */
export function reconnect(first: Pick<Row, "index" | "key">, shift: number, known: Map<string, number>, chain: Chain): boolean {
  if (previousOf(first.key, chain) || known.has(first.key)) return false;
  const before = [...known].filter(([, index]) => index === first.index - shift - 1).map(([key]) => key);
  const key = before.find((k) => !k.startsWith("other:")) ?? before[0]; // 메시지를 먼저, 없으면 구분선 같은 다른 줄
  if (!key) return false;
  chain[first.key] = key;
  return true;
}

/** 새로고침 뒤 마지막 답만 보일 때, 저장해 둔 마지막 답과 같은 글이면 앞 대화에 이어 붙인다. */
export function adoptLast(key: string, sign: string, saved: LastSeen | undefined, chain: Chain): boolean {
  if (!saved || !sign || saved.sign !== sign || key.startsWith(AFTER) || chain[key]) return false;
  const older = previousOf(saved.key, chain);
  if (!older) return false;
  chain[key] = older;
  return true;
}
export interface LastSeen { key: string; sign: string }

/** 글 자체를 저장하지 않으려고 짧은 지문으로 바꾼다. */
export function signOf(text: string): string {
  let a = 5381;
  let b = 52711;
  for (let i = 0; i < text.length; i++) {
    a = (a * 33) ^ text.charCodeAt(i);
    b = (b * 31) ^ text.charCodeAt(i);
  }
  return text ? `${text.length}-${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}` : "";
}

/** 지금 그려진 메시지에서 출발해, 기억해 둔 순서를 앞뒤로 따라가며 각 메시지의 번호를 구한다. */
export function indexMap(rows: Pick<Row, "index" | "key">[], chain: Chain): Map<string, number> {
  const found = new Map<string, number>();
  if (!rows.length) return found;
  const first = rows[0]!;
  const last = rows[rows.length - 1]!;
  for (const r of rows) found.set(r.key, r.index);

  let key = first.key;
  let index = first.index;
  for (;;) {
    const before = previousOf(key, chain);
    if (!before || found.has(before)) break;
    found.set(before, --index);
    key = before;
  }

  const next = new Map<string, string[]>();
  for (const [k, before] of Object.entries(chain)) {
    const list = next.get(before);
    if (list) list.push(k);
    else next.set(before, [k]);
  }
  const todo = [last.key];
  while (todo.length) {
    const from = todo.pop()!;
    for (const k of next.get(from) ?? []) {
      if (found.has(k)) continue;
      found.set(k, found.get(from)! + 1);
      todo.push(k);
    }
  }
  return found;
}

export function indexOf(key: string, map: Map<string, number>): number | null {
  const direct = map.get(key);
  if (direct !== undefined) return direct;
  if (!key.startsWith(AFTER)) return null;
  const before = indexOf(key.slice(AFTER.length), map);
  return before === null ? null : before + 1;
}

/** 이름이 바뀌어 직접 찾을 수 없으면, 기억해 둔 앞 메시지를 따라가 자리를 알아낸다. */
export function placeOf(key: string, map: Map<string, number>, chain: Chain): number | null {
  let at: string | undefined = key;
  for (let hops = 0; at && hops <= 5; hops++) {
    const index = indexOf(at, map);
    if (index !== null) return index + hops;
    at = previousOf(at, chain);
  }
  return null;
}

/** 그려진 메시지들의 간격(다음 메시지까지의 거리)을 기억한다. */
export function learnPitch(rows: Row[], pitch: Map<string, number>) {
  rows.forEach((r, i) => {
    const next = rows[i + 1];
    pitch.set(r.key, next && next.index === r.index + 1 ? next.top - r.top : r.height);
  });
}

/**
 * 번호 → 대화 맨 위에서부터의 거리(px).
 * 그려진 메시지는 실제 좌표 그대로다. 나머지는 기억한 높이로 계산하고,
 * 높이를 모르는 메시지는 "남은 공간 ÷ 모르는 개수"로 나눠 전체 길이와 항상 맞게 한다.
 */
export function topFinder(rows: Row[], map: Map<string, number>, pitch: Map<string, number>, contentHeight: number, lastIndex: number) {
  const exact = new Map(rows.map((r) => [r.index, r.top]));
  const known = new Map<number, number>();
  for (const [key, index] of map) {
    const h = pitch.get(key);
    if (h !== undefined) known.set(index, h);
  }
  const first = rows[0]!;
  const last = rows[rows.length - 1]!;
  const lastBottom = last.top + last.height;

  const guess = (from: number, to: number, space: number) => {
    let unknown = 0;
    for (let i = from; i <= to; i++) {
      const h = known.get(i);
      if (h === undefined) unknown++;
      else space -= h;
    }
    return unknown ? Math.max(0, space) / unknown : 0;
  };
  const above = guess(0, first.index - 1, first.top);
  const below = guess(last.index + 1, lastIndex, contentHeight - lastBottom);

  return (index: number): number => {
    const seen = exact.get(index);
    if (seen !== undefined) return seen;
    let top: number;
    if (index < first.index) {
      top = first.top;
      for (let i = index; i < first.index; i++) top -= known.get(i) ?? above;
    } else {
      top = lastBottom;
      for (let i = last.index + 1; i < index; i++) top += known.get(i) ?? below;
    }
    return Math.min(contentHeight, Math.max(0, top));
  };
}

/** 목차가 가리키는 지점. 메시지의 가운데이고, 화면보다 긴 메시지는 시작 부분이 보이도록 위에서 화면 절반만큼 내려온 곳이다. */
export const anchorOf = (top: number, height: number, view: number) => top + Math.min(height, view) / 2;

/** 그 지점이 화면 가운데에 오는 스크롤 위치. 맨 위와 맨 아래에서는 갈 수 있는 데까지만 간다. */
export const centered = (anchor: number, content: number, view: number) => Math.min(Math.max(0, content - view), Math.max(0, anchor - view / 2));

/**
 * 지금 읽고 있는 지점. 보통 화면 가운데지만, 맨 위에 가까우면 위쪽으로, 맨 아래에 가까우면 아래쪽으로 옮겨 간다.
 * 그래서 가운데에 올 수 없는 첫 대화와 마지막 대화도 빠짐없이 지나간다.
 */
export function readingPoint(scrolled: number, content: number, view: number): number {
  const max = content - view;
  if (max <= 0) return content;
  const half = view / 2;
  if (max < view) return scrolled + (view * scrolled) / max;
  if (scrolled < half) return scrolled * 2;
  if (max - scrolled < half) return scrolled + view - (max - scrolled);
  return scrolled + half;
}

/** 대화 안 위치 → 스크롤바 위 위치. 어떤 지점이 화면 가운데에 오면 손잡이의 가운데와 그 지점의 표시가 정확히 겹친다. */
export function toTrack(point: number, content: number, view: number, track: number, thumb: number): number {
  const max = content - view;
  if (max <= 0) return (point / Math.max(1, content)) * track;
  const half = view / 2;
  if (point <= half) return (point / half) * (thumb / 2);
  if (point >= content - half) return track - ((content - point) / half) * (thumb / 2);
  return ((point - half) / max) * (track - thumb) + thumb / 2;
}

export const thumbSize = (contentHeight: number, viewHeight: number, track: number) =>
  Math.min(track, Math.max(28, (viewHeight / Math.max(1, contentHeight)) * track));
