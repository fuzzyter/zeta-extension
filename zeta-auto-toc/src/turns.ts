// "약 10턴마다 확인"을 정하는 규칙. 1턴 = 답 하나와 그 앞의 내 메시지.
import type { Line } from "./types";

export const CHECK_EVERY = 10; // 몇 턴마다 확인할지
export const OVERLAP = 3; // 경계에서 놓치지 않게 앞 구간을 몇 턴 겹쳐 볼지
export const MIN_GAP = 5; // 목차끼리 최소 몇 턴 떨어져야 하는지
export const SCAN_MAX = 50; // "지금 찾기"로 한 번에 볼 수 있는 최대 턴 수
const MAX_WINDOW = 40; // 오류가 이어져도 한 번에 이보다 많이 보내지 않는다

export interface Buffer {
  period: number;
  items: (Line & { turn: number })[];
  turn: number;
  checked: number;
  lastHeading: number | null;
}

export const emptyBuffer = (period: number): Buffer => ({ period, items: [], turn: 0, checked: 0, lastHeading: null });

export function addLines(buf: Buffer, lines: Line[]) {
  for (const line of lines) {
    if (buf.items.some((i) => i.key === line.key)) continue;
    // 답이 끝난 다음 줄부터 새 턴이다. 내 메시지를 못 읽었거나 답이 연달아 와도 답 하나를 한 턴으로 센다
    if (buf.items[buf.items.length - 1]?.role !== "me") buf.turn++;
    buf.items.push({ ...line, turn: buf.turn });
  }
  buf.items = buf.items.filter((i) => i.turn > Math.max(buf.checked - OVERLAP, buf.turn - MAX_WINDOW));
}

/** 답까지 받은 턴 수 */
export const finished = (buf: Buffer) => (buf.items[buf.items.length - 1]?.role === "me" ? buf.turn - 1 : buf.turn);
export const waiting = (buf: Buffer) => Math.max(0, finished(buf) - buf.checked);
export const isDue = (buf: Buffer) => waiting(buf) >= CHECK_EVERY;
export const windowOf = (buf: Buffer) => buf.items.filter((i) => i.turn <= finished(buf));

export function markChecked(buf: Buffer, upTo: number) {
  buf.checked = Math.max(buf.checked, upTo);
  buf.items = buf.items.filter((i) => i.turn > buf.checked - OVERLAP);
}

export const farEnough = (buf: Buffer, turn: number) => buf.lastHeading === null || turn - buf.lastHeading >= MIN_GAP;

export type TurnLine = Line & { turn: number };

/** 끝난 턴만 골라 번호를 붙이고, 최근 것부터 count 턴을 남긴다. 번호는 1부터 시작한다. */
export function lastTurns(lines: Line[], count: number): TurnLine[] {
  const done = [...lines];
  while (done[done.length - 1]?.role === "me") done.pop(); // 아직 답이 오지 않은 말
  let turn = 0;
  const all = done.map((line, i) => {
    if (done[i - 1]?.role !== "me") turn++;
    return { ...line, turn };
  });
  const cut = Math.max(0, turn - count);
  return all.filter((l) => l.turn > cut).map((l) => ({ ...l, turn: l.turn - cut }));
}

/** 이미 있는 목차나 먼저 고른 목차와 가까운 것은 뺀다. 가까운 것끼리는 중요, 그다음 앞선 것을 남긴다. */
export function pickApart<T extends { turn: number; level: 1 | 2 }>(found: T[], taken: number[]): T[] {
  const used = [...taken];
  const picked: T[] = [];
  for (const f of [...found].sort((a, b) => a.level - b.level || a.turn - b.turn)) {
    if (used.some((t) => Math.abs(t - f.turn) < MIN_GAP)) continue;
    used.push(f.turn);
    picked.push(f);
  }
  return picked.sort((a, b) => a.turn - b.turn);
}
