/**
 * 带时间窗的路径规划求解器（VRPTW 个人版）
 *
 * - 每天一条路线（vehicle），支持每天独立的起终点与时间范围
 * - 自由起终点的多天行程按“链式”衔接：第二天从第一天最后一站附近出发（计入跨天路程）
 * - 时间窗语义：到达时刻 ≤ latest；早于 earliest 到达则等待到 earliest 开始
 * - 必去点惩罚极高（尽量全部安排），可选点允许放弃（按惩罚权衡）
 * - 算法：后悔插入构造 + 模拟退火（relocate / swap / 2-opt / 增删点）+ 确定性局部优化
 */

import type { DayPlan, LatLng, Place, StopVisit, TravelMode, UnassignedPlace } from '../types';

export interface DaySpec {
  startMin: number;
  endMin: number;
  /** 当天起点；null 表示接续上一天的最后位置（或第一站自由开始） */
  start: LatLng | null;
  /** 当天终点；null 表示在最后一站自由结束 */
  end: LatLng | null;
}

export interface TravelLookup {
  durationMin(from: LatLng, to: LatLng): number;
  distanceMeters(from: LatLng, to: LatLng): number;
  path?(from: LatLng, to: LatLng): LatLng[] | null;
}

export interface SolveInput {
  places: Place[];
  days: DaySpec[];
  mode: TravelMode;
  travel: TravelLookup;
  /** 可选点未安排的惩罚（分钟等效），默认 60 */
  optionalPenaltyMin?: number;
  /** 必去点未安排的惩罚，默认 1e6 */
  requiredPenaltyMin?: number;
  seed?: number;
  iterations?: number;
}

export interface SolveOutput {
  days: DayPlan[];
  unassigned: UnassignedPlace[];
  totalMeters: number;
  totalTravelMin: number;
}

const EPS = 1e-6;
const WAIT_WEIGHT = 0.2;
/** 同等路程下优先把站点排在更早的天（极小权重，只用于打破平局） */
const DAY_INDEX_WEIGHT = 0.001;

interface EvalStop {
  placeIdx: number;
  arrival: number;
  wait: number;
  serviceStart: number;
  departure: number;
  travelMin: number;
  travelMeters: number;
}

interface RouteEval {
  feasible: boolean;
  cost: number;
  startNode: number;
  travelMin: number;
  waitMin: number;
  meters: number;
  returnMin: number;
  returnMeters: number;
  finishMin: number;
  stops: EvalStop[];
}

interface Solution {
  routes: number[][];
  unassigned: Set<number>;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function cloneSolution(sol: Solution): Solution {
  return { routes: sol.routes.map((r) => r.slice()), unassigned: new Set(sol.unassigned) };
}

export function solveRoutes(input: SolveInput): SolveOutput {
  const { places, days, travel } = input;
  const n = places.length;
  const k = days.length;
  const optionalPenalty = input.optionalPenaltyMin ?? 60;
  const requiredPenalty = input.requiredPenaltyMin ?? 1e6;

  if (n === 0) {
    return { days: [], unassigned: [], totalMeters: 0, totalTravelMin: 0 };
  }

  // 节点表：地点在前，额外的起终点坐标在后
  const coords: LatLng[] = places.map((p) => ({ lng: p.lng, lat: p.lat }));
  const coordIndex = new Map<string, number>();
  const keyOf = (p: LatLng) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`;
  coords.forEach((c, i) => {
    const key = keyOf(c);
    if (!coordIndex.has(key)) coordIndex.set(key, i);
  });
  const nodeOf = (p: LatLng): number => {
    const key = keyOf(p);
    const found = coordIndex.get(key);
    if (found != null) return found;
    const idx = coords.length;
    coordIndex.set(key, idx);
    coords.push({ lng: p.lng, lat: p.lat });
    return idx;
  };
  const dayStartNode = days.map((d) => (d.start ? nodeOf(d.start) : -1));
  const dayEndNode = days.map((d) => (d.end ? nodeOf(d.end) : -1));

  const totalNodes = coords.length;
  const dur: number[][] = Array.from({ length: totalNodes }, () => new Array<number>(totalNodes).fill(0));
  const dist: number[][] = Array.from({ length: totalNodes }, () => new Array<number>(totalNodes).fill(0));
  for (let i = 0; i < totalNodes; i++) {
    for (let j = 0; j < totalNodes; j++) {
      if (i === j) continue;
      dur[i][j] = Math.max(0, travel.durationMin(coords[i], coords[j]));
      dist[i][j] = Math.max(0, travel.distanceMeters(coords[i], coords[j]));
    }
  }

  const infeasibleRoute = (startNode: number): RouteEval => ({
    feasible: false,
    cost: Infinity,
    startNode,
    travelMin: 0,
    waitMin: 0,
    meters: 0,
    returnMin: 0,
    returnMeters: 0,
    finishMin: 0,
    stops: [],
  });

  function evalRoute(dayIdx: number, seq: number[], startNode: number): RouteEval {
    const spec = days[dayIdx];
    let t = spec.startMin;
    let prev = startNode;
    let travelSum = 0;
    let waitSum = 0;
    let meters = 0;
    const stops: EvalStop[] = [];

    for (const p of seq) {
      const place = places[p];
      const dt = prev >= 0 ? dur[prev][p] : 0;
      const dm = prev >= 0 ? dist[prev][p] : 0;
      const arrival = t + dt;
      if (place.latestMin != null && arrival > place.latestMin + EPS) return infeasibleRoute(startNode);
      const earliest = place.earliestMin ?? 0;
      const serviceStart = Math.max(arrival, earliest);
      const wait = serviceStart - arrival;
      const departure = serviceStart + place.serviceMin;
      stops.push({
        placeIdx: p,
        arrival,
        wait,
        serviceStart,
        departure,
        travelMin: dt,
        travelMeters: dm,
      });
      travelSum += dt;
      waitSum += wait;
      meters += dm;
      t = departure;
      prev = p;
    }

    if (seq.length === 0) {
      return {
        feasible: true,
        cost: 0,
        startNode,
        travelMin: 0,
        waitMin: 0,
        meters: 0,
        returnMin: 0,
        returnMeters: 0,
        finishMin: spec.startMin,
        stops: [],
      };
    }

    let returnMin = 0;
    let returnMeters = 0;
    if (dayEndNode[dayIdx] >= 0) {
      returnMin = dur[prev][dayEndNode[dayIdx]];
      returnMeters = dist[prev][dayEndNode[dayIdx]];
      travelSum += returnMin;
      meters += returnMeters;
      t += returnMin;
    }
    if (t > spec.endMin + EPS) return infeasibleRoute(startNode);

    return {
      feasible: true,
      cost: travelSum + WAIT_WEIGHT * waitSum + DAY_INDEX_WEIGHT * dayIdx * seq.length,
      startNode,
      travelMin: travelSum,
      waitMin: waitSum,
      meters,
      returnMin,
      returnMeters,
      finishMin: t,
      stops,
    };
  }

  function penaltyOf(p: number): number {
    return places[p].required ? requiredPenalty : optionalPenalty;
  }

  /** 按天链式评估整个方案：自由起点的天接续前一天的最后位置 */
  function evaluateAll(sol: Solution): { cost: number; evals: RouteEval[] } {
    let cost = 0;
    let chainFrom = -1;
    const evals: RouteEval[] = [];
    for (let d = 0; d < k; d++) {
      const spec = days[d];
      const startNode = spec.start != null ? dayStartNode[d] : chainFrom;
      const seq = sol.routes[d];
      const ev = evalRoute(d, seq, startNode);
      evals.push(ev);
      if (!ev.feasible) return { cost: Infinity, evals };
      cost += ev.cost;
      if (seq.length > 0) {
        chainFrom = spec.end != null ? dayEndNode[d] : seq[seq.length - 1];
      } else if (spec.end != null) {
        chainFrom = dayEndNode[d];
      } else if (spec.start != null) {
        chainFrom = startNode;
      }
    }
    for (const p of sol.unassigned) cost += penaltyOf(p);
    return { cost, evals };
  }

  function costOf(sol: Solution): number {
    return evaluateAll(sol).cost;
  }

  const sol: Solution = {
    routes: Array.from({ length: k }, () => []),
    unassigned: new Set(places.map((_, i) => i)),
  };

  // ---------- 1. 后悔插入构造初始解 ----------
  function regretPass(requiredOnly: boolean, maxDelta: number | null): boolean {
    const baseCost = costOf(sol);
    let chosen: { p: number; d: number; pos: number; delta: number; regret: number } | null = null;
    for (const p of sol.unassigned) {
      if (places[p].required !== requiredOnly) continue;
      let best = Infinity;
      let second = Infinity;
      let bestD = -1;
      let bestPos = -1;
      for (let d = 0; d < k; d++) {
        const route = sol.routes[d];
        for (let pos = 0; pos <= route.length; pos++) {
          const candRoutes = sol.routes.map((r, i) => {
            if (i !== d) return r;
            const next = r.slice();
            next.splice(pos, 0, p);
            return next;
          });
          const candUn = new Set(sol.unassigned);
          candUn.delete(p);
          const c = evaluateAll({ routes: candRoutes, unassigned: candUn }).cost;
          if (!isFinite(c)) continue;
          const delta = c - baseCost;
          if (delta < best - 1e-9) {
            second = best;
            best = delta;
            bestD = d;
            bestPos = pos;
          } else if (delta < second - 1e-9) {
            second = delta;
          }
        }
      }
      if (bestD < 0) continue;
      if (maxDelta != null && best >= maxDelta) continue;
      const regret = second === Infinity ? 1e9 : second - best;
      if (
        !chosen ||
        regret > chosen.regret + 1e-9 ||
        (Math.abs(regret - chosen.regret) <= 1e-9 && best < chosen.delta)
      ) {
        chosen = { p, d: bestD, pos: bestPos, delta: best, regret };
      }
    }
    if (!chosen) return false;
    sol.routes[chosen.d].splice(chosen.pos, 0, chosen.p);
    sol.unassigned.delete(chosen.p);
    return true;
  }

  while (regretPass(true, null)) {
    /* 必去点优先 */
  }
  while (regretPass(false, optionalPenalty)) {
    /* 可选点只在划算时插入 */
  }

  // ---------- 2. 模拟退火 ----------
  const rng = mulberry32(input.seed ?? 20260101);
  const iterations = input.iterations ?? (n <= 10 ? 12000 : 24000);

  function propose(s: Solution): Solution | null {
    const r = rng();
    const next = cloneSolution(s);

    // 尝试把未安排的点插入随机位置
    if (r < 0.12) {
      if (!next.unassigned.size) return null;
      const arr = [...next.unassigned];
      const p = arr[Math.floor(rng() * arr.length)];
      const d = Math.floor(rng() * k);
      const route = next.routes[d];
      const pos = Math.floor(rng() * (route.length + 1));
      route.splice(pos, 0, p);
      next.unassigned.delete(p);
      return next;
    }

    // 尝试放弃一个可选点
    if (r < 0.22) {
      const cands: Array<[number, number]> = [];
      for (let d = 0; d < k; d++) {
        next.routes[d].forEach((p, i) => {
          if (!places[p].required) cands.push([d, i]);
        });
      }
      if (!cands.length) return null;
      const [d, i] = cands[Math.floor(rng() * cands.length)];
      const [p] = next.routes[d].splice(i, 1);
      next.unassigned.add(p);
      return next;
    }

    const nonEmpty: number[] = [];
    for (let d = 0; d < k; d++) if (next.routes[d].length) nonEmpty.push(d);
    if (!nonEmpty.length) return null;
    const type = rng();

    // 移动一个点到任意位置
    if (type < 0.55) {
      const d1 = nonEmpty[Math.floor(rng() * nonEmpty.length)];
      const r1 = next.routes[d1];
      const i = Math.floor(rng() * r1.length);
      const p = r1[i];
      r1.splice(i, 1);
      const d2 = Math.floor(rng() * k);
      const r2 = next.routes[d2];
      const pos = Math.floor(rng() * (r2.length + 1));
      if (d1 === d2 && pos === i) return null;
      r2.splice(pos, 0, p);
      return next;
    }

    // 交换两个点
    if (type < 0.82) {
      const d1 = nonEmpty[Math.floor(rng() * nonEmpty.length)];
      const r1 = next.routes[d1];
      const i = Math.floor(rng() * r1.length);
      const d2 = Math.floor(rng() * k);
      const r2 = next.routes[d2];
      if (!r2.length) return null;
      const j = Math.floor(rng() * r2.length);
      if (d1 === d2 && i === j) return null;
      const a = r1[i];
      const b = r2[j];
      r1[i] = b;
      r2[j] = a;
      return next;
    }

    // 同一条路线内 2-opt 翻转
    const d = nonEmpty[Math.floor(rng() * nonEmpty.length)];
    const route = next.routes[d];
    if (route.length < 2) return null;
    let i = Math.floor(rng() * route.length);
    let j = Math.floor(rng() * route.length);
    if (i === j) return null;
    if (i > j) [i, j] = [j, i];
    const seg = route.slice(i, j + 1).reverse();
    for (let t = i; t <= j; t++) route[t] = seg[t - i];
    return next;
  }

  let cur = cloneSolution(sol);
  let curCost = costOf(cur);
  let best = cloneSolution(cur);
  let bestCost = curCost;
  const T0 = 25;
  const T1 = 0.05;

  for (let it = 0; it < iterations; it++) {
    const T = T0 * Math.pow(T1 / T0, it / Math.max(1, iterations - 1));
    const cand = propose(cur);
    if (!cand) continue;
    const candCost = costOf(cand);
    if (!isFinite(candCost)) continue;
    const delta = candCost - curCost;
    if (delta <= 0 || rng() < Math.exp(-delta / T)) {
      cur = cand;
      curCost = candCost;
      if (curCost < bestCost - 1e-9) {
        best = cloneSolution(cur);
        bestCost = curCost;
      }
    }
  }

  // ---------- 3. 确定性局部优化（插入未安排点 / 移动已安排点） ----------
  const polished = cloneSolution(best);
  for (let step = 0; step < 40; step++) {
    const base = costOf(polished);
    let bestDelta = -1e-6;
    let apply: (() => void) | null = null;

    for (const p of [...polished.unassigned]) {
      for (let d = 0; d < k; d++) {
        const route = polished.routes[d];
        for (let pos = 0; pos <= route.length; pos++) {
          const cand = cloneSolution(polished);
          cand.routes[d].splice(pos, 0, p);
          cand.unassigned.delete(p);
          const c = costOf(cand);
          if (c - base < bestDelta) {
            bestDelta = c - base;
            apply = () => {
              polished.routes = cand.routes;
              polished.unassigned = cand.unassigned;
            };
          }
        }
      }
    }

    for (let d1 = 0; d1 < k; d1++) {
      const len1 = polished.routes[d1].length;
      for (let i = 0; i < len1; i++) {
        for (let d2 = 0; d2 < k; d2++) {
          const len2 = polished.routes[d2].length;
          const maxPos = d2 === d1 ? len2 - 1 : len2;
          for (let pos = 0; pos <= maxPos; pos++) {
            if (d2 === d1 && pos === i) continue;
            const cand = cloneSolution(polished);
            const [p] = cand.routes[d1].splice(i, 1);
            cand.routes[d2].splice(pos, 0, p);
            const c = costOf(cand);
            if (c - base < bestDelta) {
              bestDelta = c - base;
              apply = () => {
                polished.routes = cand.routes;
                polished.unassigned = cand.unassigned;
              };
            }
          }
        }
      }
    }

    if (!apply) break;
    apply();
  }

  // ---------- 4. 输出 ----------
  function diagnose(p: number): UnassignedPlace['reason'] {
    const place = places[p];
    if (!place.required) return 'optional';
    let individuallyPossible = false;
    for (let d = 0; d < k; d++) {
      const spec = days[d];
      if (spec.endMin <= spec.startMin) continue;
      if (place.latestMin != null && place.latestMin < spec.startMin) continue;
      const start = Math.max(spec.startMin, place.earliestMin ?? 0);
      if (start + place.serviceMin > spec.endMin + EPS) continue;
      individuallyPossible = true;
      break;
    }
    return individuallyPossible ? 'capacity' : 'time-window';
  }

  const { evals } = evaluateAll(polished);
  const dayPlans: DayPlan[] = [];
  let totalMeters = 0;
  let totalTravelMin = 0;
  for (let d = 0; d < k; d++) {
    const ev = evals[d];
    const seq = polished.routes[d];
    const stops: StopVisit[] = ev.stops.map((s, idx) => {
      const prevPoint: LatLng | null =
        idx === 0
          ? ev.startNode >= 0
            ? coords[ev.startNode]
            : null
          : (() => {
              const prevPlace = places[seq[idx - 1]];
              return prevPlace ? { lng: prevPlace.lng, lat: prevPlace.lat } : null;
            })();
      return {
        placeId: places[s.placeIdx].id,
        arrivalMin: s.arrival,
        waitMin: s.wait,
        serviceStartMin: s.serviceStart,
        departureMin: s.departure,
        travelMin: s.travelMin,
        travelMeters: s.travelMeters,
        legFrom: prevPoint ? { lng: prevPoint.lng, lat: prevPoint.lat } : null,
        status: 'pending' as const,
      };
    });
    const start = days[d].start;
    const end = days[d].end;
    dayPlans.push({
      stops,
      startAt: start ? { lng: start.lng, lat: start.lat } : null,
      endAt: end ? { lng: end.lng, lat: end.lat } : null,
      returnMin: ev.returnMin,
      returnMeters: ev.returnMeters,
      finishMin: ev.finishMin,
      totalMeters: ev.meters,
      totalTravelMin: ev.travelMin,
      totalWaitMin: ev.waitMin,
    });
    totalMeters += ev.meters;
    totalTravelMin += ev.travelMin;
  }

  const unassigned: UnassignedPlace[] = [...polished.unassigned]
    .sort((a, b) => a - b)
    .map((p) => ({ placeId: places[p].id, reason: diagnose(p) }));

  return { days: dayPlans, unassigned, totalMeters, totalTravelMin };
}
