import { Component, computed, input } from '@angular/core';
import { PuntoHistorial, PuntoPronostico } from '../services/predicciones.service';

const W = 760;
const H = 270;
const PAD = { l: 38, r: 14, t: 14, b: 28 };

const dia = (s: string) => Math.round(new Date(s + 'T00:00:00').getTime() / 86_400_000);
const corta = (s: string) => {
  const [, m, d] = s.split('-');
  return `${d}/${m}`;
};

/** Historial diario + proyección con banda de confianza (80 %). SVG puro, sigue los tokens de tema. */
@Component({
  selector: 'app-forecast-chart',
  styles: `
    :host { display: block; }
    svg { width: 100%; height: auto; display: block; overflow: visible; }
    .grid { stroke: var(--line); stroke-width: 1; }
    .axis { fill: var(--muted); font-size: 11px; }
    .hist { fill: none; stroke: color-mix(in srgb, #64748b, white var(--lift)); stroke-width: 1.8; stroke-linejoin: round; }
    .band { fill: color-mix(in srgb, var(--blue) 16%, transparent); }
    .fore { fill: none; stroke: var(--blue); stroke-width: 2.2; stroke-dasharray: 6 4; stroke-linejoin: round; }
    .dot-h { fill: color-mix(in srgb, #64748b, white var(--lift)); }
    .dot-f { fill: var(--blue); }
    .sep { stroke: var(--muted); stroke-width: 1; stroke-dasharray: 2 4; }
    .legend { display: flex; gap: 18px; flex-wrap: wrap; margin-top: 8px; font-size: 12px; color: var(--muted); }
    .legend span { display: inline-flex; align-items: center; gap: 6px; }
    .legend i { width: 18px; height: 0; border-top: 2px solid; display: inline-block; }
    .legend .l-h { border-color: color-mix(in srgb, #64748b, white var(--lift)); }
    .legend .l-f { border-color: var(--blue); border-top-style: dashed; }
    .legend .l-b { height: 10px; border: 0; background: color-mix(in srgb, var(--blue) 22%, transparent); border-radius: 2px; width: 14px; }
  `,
  template: `
    @if (g(); as c) {
      <svg [attr.viewBox]="'0 0 ' + W + ' ' + H" role="img" [attr.aria-label]="ariaLabel()">
        @for (t of c.yTicks; track t.v) {
          <line class="grid" [attr.x1]="pad.l" [attr.x2]="W - pad.r" [attr.y1]="t.y" [attr.y2]="t.y" />
          <text class="axis" [attr.x]="pad.l - 6" [attr.y]="t.y + 4" text-anchor="end">{{ t.v }}</text>
        }
        @for (t of c.xTicks; track t.x) {
          <text class="axis" [attr.x]="t.x" [attr.y]="H - 8" text-anchor="middle">{{ t.label }}</text>
        }
        <line class="sep" [attr.x1]="c.xHoy" [attr.x2]="c.xHoy" [attr.y1]="pad.t" [attr.y2]="H - pad.b" />
        <polygon class="band" [attr.points]="c.banda" />
        <polyline class="hist" [attr.points]="c.lineaHist" />
        <polyline class="fore" [attr.points]="c.lineaFore" />
        @for (p of c.puntosHist; track p.x) {
          <circle class="dot-h" [attr.cx]="p.x" [attr.cy]="p.y" r="2.2"><title>{{ p.tip }}</title></circle>
        }
        @for (p of c.puntosFore; track p.x) {
          <circle class="dot-f" [attr.cx]="p.x" [attr.cy]="p.y" r="2.6"><title>{{ p.tip }}</title></circle>
        }
      </svg>
      <div class="legend">
        <span><i class="l-h"></i> Ventas reales</span>
        <span><i class="l-f"></i> Demanda prevista</span>
        <span><i class="l-b"></i> Rango probable (80 %)</span>
      </div>
    }
  `,
})
export class ForecastChart {
  readonly historial = input.required<PuntoHistorial[]>();
  readonly pronostico = input.required<PuntoPronostico[]>();

  protected readonly W = W;
  protected readonly H = H;
  protected readonly pad = PAD;

  protected readonly ariaLabel = computed(
    () => `Gráfico de ventas de los últimos ${this.historial().length} días y demanda prevista de los próximos ${this.pronostico().length} días`,
  );

  protected readonly g = computed(() => {
    const hist = this.historial();
    const fore = this.pronostico();
    if (!hist.length || !fore.length) return null;

    const d0 = dia(hist[0].fecha);
    const d1 = dia(fore[fore.length - 1].fecha);
    const span = Math.max(1, d1 - d0);
    const x = (f: string) => PAD.l + ((dia(f) - d0) / span) * (W - PAD.l - PAD.r);

    const maxVal = Math.max(...hist.map((p) => p.unidades), ...fore.map((p) => p.superior), 1);
    const techo = Math.max(4, Math.ceil(maxVal / 4) * 4);
    const y = (v: number) => PAD.t + (1 - v / techo) * (H - PAD.t - PAD.b);

    const yTicks = [0, 1, 2, 3, 4].map((i) => {
      const v = (techo / 4) * i;
      return { v: Math.round(v * 10) / 10, y: y(v) };
    });
    const pasos = 6;
    const xTicks = Array.from({ length: pasos + 1 }, (_, i) => {
      const dd = Math.round(d0 + (span / pasos) * i);
      const f = new Date(dd * 86_400_000);
      const s = `${String(f.getUTCDate()).padStart(2, '0')}/${String(f.getUTCMonth() + 1).padStart(2, '0')}`;
      return { x: PAD.l + (i / pasos) * (W - PAD.l - PAD.r), label: s };
    });

    const pt = (f: string, v: number) => `${x(f).toFixed(1)},${y(v).toFixed(1)}`;
    const banda = [
      ...fore.map((p) => pt(p.fecha, p.superior)),
      ...[...fore].reverse().map((p) => pt(p.fecha, p.inferior)),
    ].join(' ');

    return {
      yTicks,
      xTicks,
      xHoy: x(fore[0].fecha) - 0.5 * ((W - PAD.l - PAD.r) / span),
      banda,
      lineaHist: hist.map((p) => pt(p.fecha, p.unidades)).join(' '),
      lineaFore: fore.map((p) => pt(p.fecha, p.prevista)).join(' '),
      puntosHist: hist.map((p) => ({ x: x(p.fecha), y: y(p.unidades), tip: `${corta(p.fecha)}: ${p.unidades} uds vendidas` })),
      puntosFore: fore.map((p) => ({
        x: x(p.fecha),
        y: y(p.prevista),
        tip: `${corta(p.fecha)}: ~${p.prevista.toFixed(1)} uds (rango ${p.inferior.toFixed(1)}–${p.superior.toFixed(1)})`,
      })),
    };
  });
}
