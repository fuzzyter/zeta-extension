// "약 10턴마다 확인"을 정하는 규칙. 1턴 = 답 하나와 그 앞의 내 메시지.
import type { Line } from "./types";

export const CHECK_EVERY = 10; // 몇 턴마다 확인할지
export const OVERLAP = 3; // 경계에서 놓치지 않게 앞 구간을 몇 턴 겹쳐 볼지
export const MIN_GAP = 5; // 목차끼리 최소 몇 턴 떨어져야 하는지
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
