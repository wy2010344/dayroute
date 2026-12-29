/** 离线估算模式下的轻量 SVG 示意地图：支持拖拽、滚轮缩放、选点与路线绘制 */

import type { LatLng, Theme } from '../../types';
import { buildDayLegs, collectMarkers, dayColor } from '../routes';
import type { MapAdapter, MapCallbacks, MapUpdateData } from '../providers/types';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag) as SVGElementTagNameMap[K];
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

interface ViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface DragState {
  pointerId: number;
  startX: number;
  startY: number;
  viewX: number;
  viewY: number;
  scale: number;
  moved: boolean;
}

export class SvgMapAdapter implements MapAdapter {
  private container: HTMLElement | null = null;
  private root: HTMLDivElement | null = null;
  private svg: SVGSVGElement | null = null;
  private gridG: SVGGElement | null = null;
  private routesG: SVGGElement | null = null;
  private markersG: SVGGElement | null = null;
  private emptyEl: HTMLDivElement | null = null;
  private callbacks!: MapCallbacks;
  private data: MapUpdateData | null = null;
  private theme: Theme = 'dark';
  private view: ViewBox = { x: 0, y: 0, w: 400, h: 300 };
  private refLat = 30;
  private drag: DragState | null = null;

  async mount(container: HTMLElement, callbacks: MapCallbacks, theme: Theme): Promise<void> {
    this.container = container;
    this.callbacks = callbacks;
    this.theme = theme;
    container.innerHTML = '';

    const root = document.createElement('div');
    root.className = `svgmap theme-${theme}`;

    const svg = svgEl('svg', { class: 'svgmap-svg', preserveAspectRatio: 'xMidYMid meet' });
    const gridG = svgEl('g', { class: 'svgmap-grid' });
    const routesG = svgEl('g', { class: 'svgmap-routes' });
    const markersG = svgEl('g', { class: 'svgmap-markers' });
    svg.append(gridG, routesG, markersG);

    const empty = document.createElement('div');
    empty.className = 'svgmap-empty';
    empty.innerHTML = '<strong>还没有地点</strong><span>在左侧添加地点，或加载示例行程开始规划</span>';

    const hint = document.createElement('div');
    hint.className = 'svgmap-hint';
    hint.textContent = '离线估算示意 · 设置中可切换高德 / 百度 / 腾讯地图';

    root.append(svg, empty, hint);
    container.append(root);

    this.root = root;
    this.svg = svg;
    this.gridG = gridG;
    this.routesG = routesG;
    this.markersG = markersG;
    this.emptyEl = empty;

    svg.addEventListener('wheel', this.onWheel, { passive: false });
    svg.addEventListener('pointerdown', this.onPointerDown);
    svg.addEventListener('pointermove', this.onPointerMove);
    svg.addEventListener('pointerup', this.onPointerUp);
    svg.addEventListener('pointercancel', this.onPointerUp);

    this.redraw();
  }

  update(data: MapUpdateData): void {
    this.data = data;
    this.redraw();
  }

  fit(data: MapUpdateData): void {
    this.data = data;
    if (!this.svg || !this.container) {
      this.redraw();
      return;
    }
    const pts: LatLng[] = [];
    const add = (p: LatLng | null | undefined) => {
      if (p) pts.push({ lng: p.lng, lat: p.lat });
    };
    data.places.forEach(add);
    if (data.hotel) add(data.hotel);
    if (data.plan) {
      const byId = new Map(data.places.map((p) => [p.id, p]));
      data.plan.days.forEach((day) => {
        day.stops.forEach((s) => add(byId.get(s.placeId)));
        add(day.startAt);
        add(day.endAt);
      });
    }
    if (!pts.length) {
      if (data.myLocation) {
        this.focus(data.myLocation);
        return;
      }
      this.redraw();
      return;
    }

    this.refLat = pts.reduce((s, p) => s + p.lat, 0) / pts.length;
    const proj = pts.map((p) => this.project(p));
    const minX = Math.min(...proj.map((p) => p[0]));
    const maxX = Math.max(...proj.map((p) => p[0]));
    const minY = Math.min(...proj.map((p) => p[1]));
    const maxY = Math.max(...proj.map((p) => p[1]));
    let w = Math.max(maxX - minX, 0.02) * 1.35;
    let h = Math.max(maxY - minY, 0.02) * 1.35;
    const rect = this.container.getBoundingClientRect();
    const aspect = rect.width > 0 && rect.height > 0 ? rect.width / rect.height : 1.5;
    if (w / h < aspect) w = h * aspect;
    else h = w / aspect;
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    this.view = { x: cx - w / 2, y: cy - h / 2, w, h };
    this.redraw();
  }

  setTheme(theme: Theme): void {
    this.theme = theme;
    if (this.root) this.root.className = `svgmap theme-${theme}`;
  }

  focus(point: LatLng): void {
    this.refLat = point.lat;
    const [x, y] = this.project(point);
    const k = 100 * Math.cos((this.refLat * Math.PI) / 180);
    const w = Math.max(0.035 * k, 2);
    let aspect = 1.5;
    if (this.container) {
      const rect = this.container.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) aspect = rect.width / rect.height;
    }
    const h = w / aspect;
    this.view = { x: x - w / 2, y: y - h / 2, w, h };
    this.redraw();
  }

  destroy(): void {
    if (this.svg) {
      this.svg.removeEventListener('wheel', this.onWheel);
      this.svg.removeEventListener('pointerdown', this.onPointerDown);
      this.svg.removeEventListener('pointermove', this.onPointerMove);
      this.svg.removeEventListener('pointerup', this.onPointerUp);
      this.svg.removeEventListener('pointercancel', this.onPointerUp);
    }
    if (this.root) this.root.remove();
    if (this.container) this.container.innerHTML = '';
    this.root = null;
    this.svg = null;
    this.gridG = null;
    this.routesG = null;
    this.markersG = null;
    this.emptyEl = null;
    this.data = null;
  }

  private project(p: LatLng): [number, number] {
    const k = 100 * Math.cos((this.refLat * Math.PI) / 180);
    return [p.lng * k, -p.lat * 100];
  }

  private unproject(x: number, y: number): LatLng {
    const k = 100 * Math.cos((this.refLat * Math.PI) / 180);
    return { lng: x / k, lat: -y / 100 };
  }

  private renderGrid(): void {
    if (!this.gridG) return;
    this.gridG.innerHTML = '';
    const { x, y, w, h } = this.view;
    const target = w / 8;
    const pow = Math.pow(10, Math.floor(Math.log10(target)));
    const ratio = target / pow;
    const step = (ratio >= 5 ? 5 : ratio >= 2 ? 2 : 1) * pow;
    const attrs = { stroke: 'var(--map-grid)', 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke' };
    const startX = Math.floor(x / step) * step;
    const startY = Math.floor(y / step) * step;
    for (let gx = startX; gx <= x + w; gx += step) {
      this.gridG.appendChild(svgEl('line', { x1: gx, y1: y, x2: gx, y2: y + h, ...attrs }));
    }
    for (let gy = startY; gy <= y + h; gy += step) {
      this.gridG.appendChild(svgEl('line', { x1: x, y1: gy, x2: x + w, y2: gy, ...attrs }));
    }
  }

  private redraw(): void {
    if (!this.svg || !this.gridG || !this.routesG || !this.markersG || !this.emptyEl) return;
    this.svg.setAttribute('viewBox', `${this.view.x} ${this.view.y} ${this.view.w} ${this.view.h}`);
    this.gridG.innerHTML = '';
    this.routesG.innerHTML = '';
    this.markersG.innerHTML = '';
    this.renderGrid();

    const data = this.data;
    if (!data || (!data.places.length && !data.plan && !data.myLocation && !data.draftPoint)) {
      this.emptyEl.style.display = 'flex';
      return;
    }
    this.emptyEl.style.display = 'none';
    const routesG = this.routesG!;
    const markersG = this.markersG!;

    const { places, plan, mode, selectedPlaceId, hotel, myLocation, draftPoint } = data;

    if (plan) {
      plan.days.forEach((day, d) => {
        for (const leg of buildDayLegs(day, places, mode, 'offline')) {
          if (leg.path.length < 2) continue;
          const points = leg.path
            .map((p) => this.project(p))
            .map((p) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`)
            .join(' ');
          const casing = svgEl('polyline', {
            points,
            fill: 'none',
            stroke: 'var(--map-route-casing)',
            'stroke-width': leg.kind === 'return' ? 5 : 8,
            'stroke-opacity': leg.kind === 'return' ? 0.35 : 0.7,
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
            'stroke-dasharray': leg.kind === 'return' ? '7 7' : '',
            'vector-effect': 'non-scaling-stroke',
            class: 'svg-route',
          });
          const line = svgEl('polyline', {
            points,
            fill: 'none',
            stroke: dayColor(d),
            'stroke-width': leg.kind === 'return' ? 2.6 : 4.2,
            'stroke-opacity': leg.kind === 'return' ? 0.65 : 1,
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
            'stroke-dasharray': leg.kind === 'return' ? '7 7' : '',
            'vector-effect': 'non-scaling-stroke',
            class: 'svg-route',
          });
          routesG.appendChild(casing);
          routesG.appendChild(line);
        }
      });
    }

    const scale = this.view.w / 1000;

    if (hotel) {
      const [hx, hy] = this.project(hotel);
      const g = svgEl('g', {
        transform: `translate(${hx} ${hy}) scale(${scale})`,
        class: 'svg-marker is-hotel',
      });
      g.appendChild(
        svgEl('rect', { x: -16, y: -16, width: 32, height: 32, rx: 9, fill: '#5e5ce6', stroke: '#ffffff', 'stroke-width': 3 }),
      );
      const t = svgEl('text', {
        'text-anchor': 'middle',
        dy: '0.35em',
        fill: '#ffffff',
        'font-size': 17,
        'font-weight': 700,
        'font-family': "-apple-system, BlinkMacSystemFont, 'SF Pro Rounded', 'PingFang SC', sans-serif",
      });
      t.textContent = '宿';
      g.append(t);
      markersG.appendChild(g);
    }

    if (myLocation) {
      const [mx, my] = this.project(myLocation);
      const g = svgEl('g', {
        transform: `translate(${mx} ${my}) scale(${scale})`,
        class: 'svg-marker is-me',
      });
      g.appendChild(svgEl('circle', { r: 32, fill: '#007aff', 'fill-opacity': 0.22 }));
      g.appendChild(
        svgEl('circle', { r: 15, fill: '#007aff', stroke: '#ffffff', 'stroke-width': 3.5 }),
      );
      const label = svgEl('text', {
        y: 48,
        'text-anchor': 'middle',
        class: 'svg-marker-label',
        'font-size': 16,
        'font-weight': 600,
      });
      label.textContent = '当前位置';
      g.appendChild(label);
      markersG.appendChild(g);
    }

    for (const info of collectMarkers(places, plan)) {
      const [x, y] = this.project(info.place);
      const selected = info.place.id === selectedPlaceId;
      const muted = info.status === 'unplanned' || info.status === 'skipped';
      const g = svgEl('g', {
        transform: `translate(${x} ${y}) scale(${scale})`,
        class: `svg-marker${selected ? ' is-selected' : ''}${info.status === 'done' ? ' is-done' : ''}${muted ? ' is-muted' : ''}`,
        'data-id': info.place.id,
      });
      if (selected) {
        g.appendChild(
          svgEl('circle', { r: 28, fill: 'none', stroke: info.color, 'stroke-width': 2.5, 'stroke-opacity': 0.8, 'stroke-dasharray': '4 4' }),
        );
      }
      g.appendChild(
        svgEl('circle', {
          r: info.order != null ? 19 : 14,
          fill: info.color,
          stroke: '#ffffff',
          'stroke-width': 3,
        }),
      );
      const text = svgEl('text', {
        'text-anchor': 'middle',
        dy: '0.35em',
        fill: '#ffffff',
        'font-size': info.order != null ? 19 : 17,
        'font-weight': 700,
        'font-family': "-apple-system, BlinkMacSystemFont, 'SF Pro Rounded', 'PingFang SC', sans-serif",
      });
      text.textContent = info.order != null ? String(info.order) : info.status === 'skipped' ? '×' : '+';
      g.appendChild(text);
      if (selected) {
        const label = svgEl('text', {
          y: 50,
          'text-anchor': 'middle',
          class: 'svg-marker-label',
          'font-size': 17,
          'font-weight': 600,
        });
        label.textContent = info.place.name;
        g.appendChild(label);
      }
      g.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.callbacks.onSelectPlace(info.place.id);
      });
      markersG.appendChild(g);
    }

    if (draftPoint) {
      const [dx, dy] = this.project(draftPoint);
      const g = svgEl('g', {
        transform: `translate(${dx} ${dy}) scale(${scale})`,
        class: 'svg-marker is-draft',
      });
      const ping = svgEl('circle', {
        r: 22,
        fill: 'none',
        stroke: '#0a84ff',
        'stroke-width': 3,
        'stroke-opacity': 0.65,
      });
      ping.appendChild(
        svgEl('animate', { attributeName: 'r', values: '22;46', dur: '1.6s', repeatCount: 'indefinite' }),
      );
      ping.appendChild(
        svgEl('animate', {
          attributeName: 'stroke-opacity',
          values: '0.65;0',
          dur: '1.6s',
          repeatCount: 'indefinite',
        }),
      );
      g.appendChild(ping);
      g.appendChild(svgEl('circle', { r: 21, fill: '#0a84ff', stroke: '#ffffff', 'stroke-width': 3.5 }));
      const plus = svgEl('text', {
        'text-anchor': 'middle',
        dy: '0.35em',
        fill: '#ffffff',
        'font-size': 23,
        'font-weight': 700,
        'font-family': "-apple-system, BlinkMacSystemFont, 'SF Pro Rounded', 'PingFang SC', sans-serif",
      });
      plus.textContent = '+';
      g.appendChild(plus);
      const lbl = svgEl('text', {
        y: 52,
        'text-anchor': 'middle',
        class: 'svg-marker-label',
        'font-size': 16,
        'font-weight': 600,
      });
      lbl.textContent = draftPoint.label || '新地点';
      g.appendChild(lbl);
      markersG.appendChild(g);
    }
  }

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    if (!this.svg) return;
    const ctm = this.svg.getScreenCTM();
    if (!ctm) return;
    const pt = this.svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const loc = pt.matrixTransform(ctm.inverse());
    const factor = e.deltaY > 0 ? 1.15 : 1 / 1.15;
    const newW = Math.min(3000, Math.max(0.002, this.view.w * factor));
    const actual = newW / this.view.w;
    this.view = {
      x: loc.x - (loc.x - this.view.x) * actual,
      y: loc.y - (loc.y - this.view.y) * actual,
      w: newW,
      h: this.view.h * actual,
    };
    this.redraw();
  };

  private onPointerDown = (e: PointerEvent) => {
    if (!this.svg) return;
    const target = e.target as Element | null;
    if (target?.closest?.('.svg-marker')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const rect = this.svg.getBoundingClientRect();
    const scale = Math.max(
      this.view.w / Math.max(1, rect.width),
      this.view.h / Math.max(1, rect.height),
    );
    this.drag = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      viewX: this.view.x,
      viewY: this.view.y,
      scale,
      moved: false,
    };
    try {
      this.svg.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  private onPointerMove = (e: PointerEvent) => {
    const d = this.drag;
    if (!d || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (Math.abs(dx) + Math.abs(dy) > 4) d.moved = true;
    if (d.moved) {
      this.view = { ...this.view, x: d.viewX - dx * d.scale, y: d.viewY - dy * d.scale };
      this.redraw();
    }
  };

  private onPointerUp = (e: PointerEvent) => {
    const d = this.drag;
    if (!d || d.pointerId !== e.pointerId) return;
    this.drag = null;
    try {
      this.svg?.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    if (!d.moved && this.data?.pickMode && this.svg) {
      const ctm = this.svg.getScreenCTM();
      if (!ctm) return;
      const pt = this.svg.createSVGPoint();
      pt.x = e.clientX;
      pt.y = e.clientY;
      const loc = pt.matrixTransform(ctm.inverse());
      this.callbacks.onPickPoint(this.unproject(loc.x, loc.y));
    }
  };
}
