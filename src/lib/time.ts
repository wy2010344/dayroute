/** 时间解析、格式化与日期工具（全部按本地时间处理） */

export const MINUTES_PER_DAY = 24 * 60;

export function parseClock(input: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(input.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mm = Number(m[2]);
  if (h < 0 || h > 23 || mm < 0 || mm > 59) return null;
  return h * 60 + mm;
}

export function formatClock(min: number): string {
  if (!isFinite(min)) return '--:--';
  const total = Math.round(min);
  const wrapped = ((total % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatDuration(min: number): string {
  const total = Math.round(min);
  if (total < 60) return `${total} 分钟`;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return m ? `${h} 小时 ${m} 分` : `${h} 小时`;
}

export function formatDistance(meters: number): string {
  if (!isFinite(meters)) return '—';
  if (meters < 1000) return `${Math.round(meters)} 米`;
  return `${(meters / 1000).toFixed(1)} 公里`;
}

export function todayISO(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function parseISODate(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (d.getFullYear() !== Number(m[1]) || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) return null;
  return d;
}

export function addDaysISO(s: string, n: number): string {
  const d = parseISODate(s) ?? new Date();
  d.setDate(d.getDate() + n);
  return todayISO(d);
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/** 返回 “12月28日 周一” 形式 */
export function formatDateCN(s: string): string {
  const d = parseISODate(s);
  if (!d) return s;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${WEEKDAYS[d.getDay()]}`;
}

/** 返回 “今天” / “明天” / 空字符串 */
export function relativeDayLabel(s: string): string {
  const today = todayISO();
  if (s === today) return '今天';
  if (s === addDaysISO(today, 1)) return '明天';
  if (s === addDaysISO(today, -1)) return '昨天';
  return '';
}

export function minutesOfNow(d = new Date()): number {
  return d.getHours() * 60 + d.getMinutes();
}

/** 把 YYYY-MM-DD + 分钟数组合成本地 Date */
export function dateAtMinutes(iso: string, minutes: number): Date {
  const d = parseISODate(iso) ?? new Date();
  d.setHours(0, Math.round(minutes), 0, 0);
  return d;
}

export function formatICSDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
}
