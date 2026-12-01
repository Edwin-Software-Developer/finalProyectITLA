import { Component, computed, input } from '@angular/core';

export interface BarItem {
  label: string;
  value: number;
  /** Texto del tooltip (si no se pasa, "etiqueta: valor"). */
  tip?: string;
  highlight?: boolean;
}

/** Columnas simples en SVG (patrón semanal, evolución por semanas). */
@Component({
  selector: 'app-bar-chart',
  styles: `
    :host { display: block; }
    svg { width: 100%; height: auto; display: block; }
    .grid { stroke: var(--line); stroke-width: 1; }
    .axis { fill: var(--muted); font-size: 11px; }
    .bar { fill: color-mix(in srgb, var(--blue) 55%, var(--surface)); }
    .bar-hi { fill: var(--blue); }
    .ref { stroke: var(--muted); stroke-width: 1; stroke-dasharray: 4 4; }
  `,
  template: `
    @if (g(); as c) {
      <svg [attr.viewBox]="'0 0 ' + W + ' ' + height()" role="img" [attr.aria-label]="ariaLabel()">
        @for (t of c.ticks; track t.v) {
          <line class="grid" [attr.x1]="padL" [attr.x2]="W - 8" [attr.y1]="t.y" [attr.y2]="t.y" />
          <text class="axis" [attr.x]="padL - 6" [attr.y]="t.y + 4" text-anchor="end">{{ t.v }}</text>
        }
        @for (b of c.bars; track b.i) {
          <rect [class]="b.highlight ? 'bar bar-hi' : 'bar'" [attr.x]="b.x" [attr.y]="b.y" [attr.width]="c.bw" [attr.height]="b.h" rx="3">
            <title>{{ b.tip }}</title>
          </rect>
          @if (b.showLabel) {
            <text class="axis" [attr.x]="b.x + c.bw / 2" [attr.y]="height() - 8" text-anchor="middle">{{ b.label }}</text>
          }
        }
        @if (c.refY !== null) {
          <line class="ref" [attr.x1]="padL" [attr.x2]="W - 8" [attr.y1]="c.refY" [attr.y2]="c.refY" />
        }
      </svg>
    }
  `,
})
export class BarChart {
  readonly items = input.required<BarItem[]>();
  readonly ariaLabel = input('Gráfico de barras');
  /** Muestra una etiqueta de eje cada N barras. */
  readonly labelEvery = input(1);
  readonly height = input(220);
  /** Línea de referencia horizontal (p. ej. 1.0 = día promedio). */
  readonly reference = input<number | null>(null);

  /** Ancho del lienzo: menor en tarjetas angostas para que la letra no se encoja. */
  readonly width = input(700);
  protected get W(): number { return this.width(); }
  protected readonly padL = 36;

  protected readonly g = computed(() => {
    const items = this.items();
    if (!items.length) return null;
    const H = this.height();
    const top = 12;
    const bottom = 26;
    const maxVal = Math.max(...items.map((i) => i.value), this.reference() ?? 0, 1);
    const techo = niceCeil(maxVal * 1.08);
    const y = (v: number) => top + (1 - v / techo) * (H - top - bottom);
    const slot = (this.W - this.padL - 8) / items.length;
    const bw = Math.min(46, slot * 0.68);
    const every = this.labelEvery();

    return {
      bw,
      ticks: [0, 1, 2, 3, 4].map((i) => ({ v: Math.round(((techo / 4) * i) * 10) / 10, y: y((techo / 4) * i) })),
      bars: items.map((it, i) => ({
        i,
        x: this.padL + slot * i + (slot - bw) / 2,
        y: y(it.value),
        h: Math.max(0, H - bottom - y(it.value)),
        label: it.label,
        highlight: !!it.highlight,
        showLabel: i % every === 0,
        tip: it.tip ?? `${it.label}: ${it.value}`,
      })),
      refY: this.reference() === null ? null : y(this.reference()!),
    };
  });
}

/** Siguiente valor "redondo" (1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10 × 10ⁿ) para que el eje tenga marcas legibles. */
function niceCeil(x: number): number {
  if (x <= 0) return 4;
  const mag = Math.pow(10, Math.floor(Math.log10(x)));
  const base = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((b) => b * mag >= x) ?? 10;
  return base * mag;
}
