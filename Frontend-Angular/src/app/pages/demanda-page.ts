import { DatePipe, DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { LucideRefreshCw } from '@lucide/angular';
import { BarChart, BarItem } from '../components/bar-chart';
import { EstadoIA, IaAnalisis } from '../components/ia-analisis';
import { apiErrorMessage } from '../services/api';
import { AnalisisDemanda, AnalisisIA, PrediccionesService, VariacionItem } from '../services/predicciones.service';

type LoadState = 'loading' | 'ready' | 'error';

@Component({
  selector: 'app-demanda-page',
  imports: [DatePipe, DecimalPipe, NgTemplateOutlet, LucideRefreshCw, BarChart, IaAnalisis],
  styleUrl: './productos-page.css',
  styles: `
    .notice { margin-bottom: 14px; padding: 12px 16px; border-radius: 10px; background: color-mix(in srgb, #eef4ff var(--tint), var(--surface)); color: color-mix(in srgb, #1e3a8a, white var(--lift)); font-size: 14px; }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; margin-bottom: 18px; }
    .kpi { border: 1px solid var(--line); border-radius: 12px; padding: 14px 16px; background: var(--surface); display: flex; flex-direction: column; gap: 4px; }
    .kpi span { font-size: 12px; color: var(--muted); }
    .kpi strong { font-size: 24px; color: var(--ink); }
    .kpi small { color: var(--muted); font-size: 12px; }
    .sube { color: color-mix(in srgb, #16a34a, white var(--lift)); }
    .baja { color: color-mix(in srgb, #dc2626, white var(--lift)); }
    .grid2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; margin-bottom: 18px; }
    @media (max-width: 900px) { .grid2 { grid-template-columns: 1fr; } }
    .card { padding: 20px 22px; margin-bottom: 18px; }
    .grid2 .card { margin-bottom: 0; }
    .card h2 { margin: 0 0 4px; font-size: 16px; color: var(--ink); }
    .card .sub { margin: 0 0 12px; color: var(--muted); font-size: 13px; }
    .vacio { color: var(--muted); font-size: 14px; margin: 8px 0 0; }
    table { width: 100%; border-collapse: collapse; font-size: 14px; }
    th { text-align: left; font-size: 12px; color: var(--muted); font-weight: 600; padding: 6px 8px; border-bottom: 1px solid var(--line); }
    td { padding: 9px 8px; border-bottom: 1px solid var(--line); color: var(--ink); }
    th.num, td.num { text-align: right; font-variant-numeric: tabular-nums; }
    td small { display: block; color: var(--muted); }
    .clase { display: inline-block; min-width: 24px; text-align: center; padding: 1px 8px; border-radius: 999px; font-size: 12px; font-weight: 700; }
    .clase-A { background: color-mix(in srgb, #dcfce7 var(--tint), var(--surface)); color: color-mix(in srgb, #15803d, white var(--lift)); }
    .clase-B { background: color-mix(in srgb, #fef3c7 var(--tint), var(--surface)); color: color-mix(in srgb, #b45309, white var(--lift)); }
    .clase-C { background: color-mix(in srgb, #eef2f7 var(--tint), var(--surface)); color: color-mix(in srgb, #475569, white var(--lift)); }
    .ia { margin-top: 18px; }
  `,
  template: `
    <div class="dashboard-content mx-auto w-full">
      <div class="page-heading">
        <div>
          <div class="eyebrow"><span class="eyebrow-dot"></span> INTELIGENCIA ARTIFICIAL</div>
          <h1>Análisis de demanda</h1>
          <p>Cómo se comportan las ventas: tendencias, días fuertes, productos que concentran la venta y qué esperar.</p>
        </div>
        <button class="icon-button" aria-label="Recalcular" title="Recalcular" (click)="load()">
          <svg lucideRefreshCw [size]="16"></svg>
        </button>
      </div>

      @switch (state()) {
        @case ('loading') {
          <section class="panel products-empty">Analizando ventas…</section>
        }
        @case ('error') {
          <section class="panel products-empty products-error" role="alert">
            <strong>No se pudo cargar el análisis</strong>
            <span>{{ loadError() }}</span>
            <button class="primary-button" (click)="load()">Reintentar</button>
          </section>
        }
        @default {
          @if (datos(); as d) {
            @if (d.semanas.length === 0 || d.unidadesUltimos28Dias <= 0) {
              <section class="panel products-empty">Aún no hay ventas recientes para analizar.</section>
            } @else {
              @if (d.diasDesdeCorte > 1) {
                <div class="notice">
                  La última venta registrada es del {{ d.fechaCorte | date: 'dd/MM/yyyy' }} ({{ d.diasDesdeCorte }} días atrás). El análisis usa el historial hasta esa fecha.
                </div>
              }

              <div class="kpis">
                <div class="kpi">
                  <span>Unidades vendidas (28 días)</span>
                  <strong>{{ d.unidadesUltimos28Dias | number: '1.0-0' }}</strong>
                  <small [class.sube]="(d.variacionUnidades28DiasPct ?? 0) > 0" [class.baja]="(d.variacionUnidades28DiasPct ?? 0) < 0">{{ variacion(d.variacionUnidades28DiasPct) }} vs. 28 días previos</small>
                </div>
                <div class="kpi">
                  <span>Proyección próximos 14 días</span>
                  <strong>{{ d.pronosticoProximos14Dias | number: '1.0-0' }}</strong>
                  <small [class.sube]="(d.cambioPronosticoPct ?? 0) > 0" [class.baja]="(d.cambioPronosticoPct ?? 0) < 0">{{ variacion(d.cambioPronosticoPct) }} vs. últimos 14 días ({{ d.unidadesUltimos14Dias | number: '1.0-0' }})</small>
                </div>
                <div class="kpi">
                  <span>Productos clase A</span>
                  <strong>{{ d.abc.claseA }}</strong>
                  <small>Suman el {{ d.abc.porcentajeUnidadesA | number: '1.0-0' }} % de las unidades (90 días)</small>
                </div>
                <div class="kpi">
                  <span>Demanda irregular</span>
                  <strong>{{ d.irregulares.length }}</strong>
                  <small>Productos con ventas muy variables</small>
                </div>
              </div>

              <section class="panel card">
                <h2>Evolución semanal</h2>
                <p class="sub">Unidades vendidas por semana, últimas {{ d.semanas.length }} semanas. Pasa el cursor sobre una barra para ver el detalle.</p>
                <app-bar-chart [items]="semanas()" [labelEvery]="4" [height]="230" ariaLabel="Unidades vendidas por semana" />
              </section>

              <div class="grid2">
                <section class="panel card">
                  <h2>Patrón por día de la semana</h2>
                  <p class="sub">Índice de ventas (1.0 = día promedio), últimas 12 semanas.</p>
                  <app-bar-chart [items]="patron()" [height]="230" [width]="420" [reference]="1" ariaLabel="Índice de ventas por día de la semana" />
                </section>

                <section class="panel card">
                  <h2>Categorías</h2>
                  <p class="sub">Últimos 28 días frente a los 28 anteriores.</p>
                  @if (d.categorias.length === 0) {
                    <p class="vacio">Sin datos de categorías.</p>
                  } @else {
                    <table>
                      <thead><tr><th>Categoría</th><th class="num">Antes</th><th class="num">Ahora</th><th class="num">Cambio</th></tr></thead>
                      <tbody>
                        @for (c of d.categorias; track c.nombre) {
                          <tr>
                            <td>{{ c.nombre }}</td>
                            <td class="num">{{ c.anterior | number: '1.0-0' }}</td>
                            <td class="num">{{ c.actual | number: '1.0-0' }}</td>
                            <td class="num" [class.sube]="(c.variacionPct ?? 0) > 0" [class.baja]="(c.variacionPct ?? 0) < 0">{{ variacion(c.variacionPct) }}</td>
                          </tr>
                        }
                      </tbody>
                    </table>
                  }
                </section>
              </div>

              <div class="grid2">
                <section class="panel card">
                  <h2>Productos en crecimiento</h2>
                  <p class="sub">Mayor aumento de ventas en 28 días.</p>
                  @if (d.crecimiento.length === 0) { <p class="vacio">Ningún producto crece de forma destacable.</p> }
                  @else { <ng-container *ngTemplateOutlet="variaciones; context: { $implicit: d.crecimiento }" /> }
                </section>
                <section class="panel card">
                  <h2>Productos en descenso</h2>
                  <p class="sub">Mayor caída de ventas en 28 días.</p>
                  @if (d.descenso.length === 0) { <p class="vacio">Ningún producto muestra caídas destacables.</p> }
                  @else { <ng-container *ngTemplateOutlet="variaciones; context: { $implicit: d.descenso }" /> }
                </section>
              </div>

              <div class="grid2">
                <section class="panel card">
                  <h2>Concentración de ventas (ABC)</h2>
                  <p class="sub">A: los productos que suman el 80 % de las unidades. B: hasta el 95 %. C: el resto.</p>
                  <table>
                    <thead><tr><th>Producto</th><th class="num">Unidades</th><th class="num">Acumulado</th><th>Clase</th></tr></thead>
                    <tbody>
                      @for (i of d.abc.principales; track i.sku) {
                        <tr>
                          <td>{{ i.producto }}<small>{{ i.sku }}</small></td>
                          <td class="num">{{ i.unidades | number: '1.0-0' }}</td>
                          <td class="num">{{ i.porcentajeAcumulado | number: '1.0-1' }} %</td>
                          <td><span [class]="'clase clase-' + i.clase">{{ i.clase }}</span></td>
                        </tr>
                      }
                    </tbody>
                  </table>
                  <p class="sub" style="margin-top:10px">{{ d.abc.claseA }} productos clase A · {{ d.abc.claseB }} clase B · {{ d.abc.claseC }} clase C</p>
                </section>
                <section class="panel card">
                  <h2>Demanda irregular</h2>
                  <p class="sub">Ventas semanales muy variables (coeficiente de variación ≥ 0,5): más difíciles de pronosticar.</p>
                  @if (d.irregulares.length === 0) {
                    <p class="vacio">Ningún producto con ventas irregulares: el pronóstico es confiable en general.</p>
                  } @else {
                    <table>
                      <thead><tr><th>Producto</th><th class="num">Prom. semanal</th><th class="num">Variación</th></tr></thead>
                      <tbody>
                        @for (i of d.irregulares; track i.sku) {
                          <tr>
                            <td>{{ i.producto }}<small>{{ i.sku }}</small></td>
                            <td class="num">{{ i.promedioSemanal | number: '1.0-1' }}</td>
                            <td class="num">{{ i.coeficienteVariacion | number: '1.2-2' }}</td>
                          </tr>
                        }
                      </tbody>
                    </table>
                  }
                </section>
              </div>

              <div class="ia">
                <app-ia-analisis
                  titulo="Interpretación con IA"
                  descripcion="La IA explica qué significan estas tendencias para las compras, el personal y las promociones."
                  [estado]="estadoIA()"
                  [analisis]="analisis()"
                  [error]="errorIA()"
                  [aviso]="avisoIA()"
                  (generar)="analizar()" />
              </div>
            }
          }
        }
      }
    </div>

    <ng-template #variaciones let-items>
      <table>
        <thead><tr><th>Producto</th><th class="num">Antes</th><th class="num">Ahora</th><th class="num">Cambio</th></tr></thead>
        <tbody>
          @for (p of items; track p.sku) {
            <tr>
              <td>{{ p.nombre }}<small>{{ p.sku }}</small></td>
              <td class="num">{{ p.anterior | number: '1.0-0' }}</td>
              <td class="num">{{ p.actual | number: '1.0-0' }}</td>
              <td class="num" [class.sube]="(p.variacionPct ?? 0) > 0" [class.baja]="(p.variacionPct ?? 0) < 0">{{ variacion(p.variacionPct) }}</td>
            </tr>
          }
        </tbody>
      </table>
    </ng-template>
  `,
})
export class DemandaPage implements OnInit {
  private readonly api = inject(PrediccionesService);

  protected readonly state = signal<LoadState>('loading');
  protected readonly loadError = signal('');
  protected readonly datos = signal<AnalisisDemanda | null>(null);

  protected readonly estadoIA = signal<EstadoIA>('vacio');
  protected readonly analisis = signal<AnalisisIA | null>(null);
  protected readonly errorIA = signal('');
  protected readonly avisoIA = signal('');

  protected readonly semanas = computed<BarItem[]>(() =>
    (this.datos()?.semanas ?? []).map((s) => {
      const [, m, dd] = s.desde.split('-');
      return { label: `${dd}/${m}`, value: s.unidades, tip: `Semana desde el ${dd}/${m}: ${Math.round(s.unidades)} uds` };
    }),
  );

  protected readonly patron = computed<BarItem[]>(() => {
    const dias = this.datos()?.patronSemanal ?? [];
    const maximo = Math.max(...dias.map((p) => p.indice), 0);
    return dias.map((p) => ({
      label: p.dia.slice(0, 3),
      value: p.indice,
      highlight: p.indice === maximo,
      tip: `${p.dia}: índice ${p.indice} (~${p.promedioUnidades} uds, ${p.participacionPct} % de la semana)`,
    }));
  });

  ngOnInit(): void {
    this.load();
  }

  protected variacion(pct: number | null): string {
    return pct === null ? '—' : `${pct > 0 ? '+' : ''}${pct.toFixed(1)} %`;
  }

  protected load(): void {
    this.state.set('loading');
    this.api.demanda().subscribe({
      next: (d) => {
        this.datos.set(d);
        this.state.set('ready');
      },
      error: (err) => {
        this.loadError.set(apiErrorMessage(err, 'No se pudo cargar el análisis de demanda.'));
        this.state.set('error');
      },
    });
  }

  protected analizar(): void {
    this.estadoIA.set('generando');
    this.avisoIA.set('');
    this.api.analizarDemanda().subscribe({
      next: (a) => {
        this.analisis.set(a);
        this.estadoIA.set('listo');
      },
      error: (err) => {
        const msg =
          err?.status === 429
            ? 'Demasiados análisis seguidos. Espera un minuto e inténtalo de nuevo.'
            : apiErrorMessage(err, 'No se pudo generar el análisis con IA.');
        if (this.analisis()) {
          this.avisoIA.set(msg);
          this.estadoIA.set('listo');
        } else {
          this.errorIA.set(msg);
          this.estadoIA.set('error');
        }
      },
    });
  }
}
