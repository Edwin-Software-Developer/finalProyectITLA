import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { LucideRefreshCw } from '@lucide/angular';
import { BarChart, BarItem } from '../components/bar-chart';
import { ForecastChart } from '../components/forecast-chart';
import { EstadoIA, IaAnalisis } from '../components/ia-analisis';
import { apiErrorMessage } from '../services/api';
import {
  AnalisisIA,
  DetallePronostico,
  NivelRiesgo,
  PrediccionesService,
  ProductoPronostico,
  ResumenPredicciones,
} from '../services/predicciones.service';

type LoadState = 'loading' | 'ready' | 'error';

const ETIQUETA: Record<NivelRiesgo, string> = {
  critico: 'Crítico',
  atencion: 'Atención',
  normal: 'Normal',
  sobrestock: 'Sobrestock',
};

@Component({
  selector: 'app-predicciones-page',
  imports: [DatePipe, DecimalPipe, LucideRefreshCw, ForecastChart, BarChart, IaAnalisis],
  // Misma apariencia de tabla que Productos / Reposición.
  styleUrl: './productos-page.css',
  styles: `
    .horizonte { display: inline-flex; align-items: center; gap: 8px; color: var(--muted); font-size: 13px; }
    .notice { margin-bottom: 14px; padding: 12px 16px; border-radius: 10px; background: color-mix(in srgb, #eef4ff var(--tint), var(--surface)); color: color-mix(in srgb, #1e3a8a, white var(--lift)); font-size: 14px; }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin-bottom: 18px; }
    .kpi { border: 1px solid var(--line); border-radius: 12px; padding: 14px 16px; background: var(--surface); display: flex; flex-direction: column; gap: 4px; }
    .kpi span { font-size: 12px; color: var(--muted); }
    .kpi strong { font-size: 24px; color: var(--ink); }
    .kpi small { color: var(--muted); font-size: 12px; }
    .rojo { color: color-mix(in srgb, #dc2626, white var(--lift)) !important; }
    .naranja { color: color-mix(in srgb, #d97706, white var(--lift)) !important; }
    .verde { color: color-mix(in srgb, #16a34a, white var(--lift)) !important; }
    .detalle { padding: 20px 22px; margin-bottom: 18px; }
    .detalle-cab { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; }
    .detalle-cab h2 { margin: 0; font-size: 17px; color: var(--ink); }
    .detalle-cab small { color: var(--muted); }
    .mini { display: flex; gap: 22px; flex-wrap: wrap; }
    .mini div { display: flex; flex-direction: column; font-size: 12px; color: var(--muted); }
    .mini strong { font-size: 16px; color: var(--ink); }
    .detalle-grid { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: 22px; }
    .detalle h3 { margin: 0 0 6px; font-size: 13px; color: var(--muted); font-weight: 600; }
    @media (max-width: 900px) { .detalle-grid { grid-template-columns: 1fr; } }
    .estado { display: inline-block; padding: 2px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; background: color-mix(in srgb, #eef2f7 var(--tint), var(--surface)); color: color-mix(in srgb, #475569, white var(--lift)); }
    .estado-critico { background: color-mix(in srgb, #fee2e2 var(--tint), var(--surface)); color: color-mix(in srgb, #b91c1c, white var(--lift)); }
    .estado-atencion { background: color-mix(in srgb, #fef3c7 var(--tint), var(--surface)); color: color-mix(in srgb, #b45309, white var(--lift)); }
    .estado-sobrestock { background: color-mix(in srgb, #e0f2fe var(--tint), var(--surface)); color: color-mix(in srgb, #0369a1, white var(--lift)); }
    .estado-normal { background: color-mix(in srgb, #dcfce7 var(--tint), var(--surface)); color: color-mix(in srgb, #15803d, white var(--lift)); }
    tr.sel td { background: color-mix(in srgb, var(--blue) 8%, transparent); }
    .link { all: unset; cursor: pointer; font-weight: 700; color: var(--ink); }
    .link:hover, .link:focus-visible { text-decoration: underline; }
    .tend-up { color: color-mix(in srgb, #16a34a, white var(--lift)); }
    .tend-down { color: color-mix(in srgb, #dc2626, white var(--lift)); }
    .ia { margin-top: 18px; }
  `,
  template: `
    <div class="dashboard-content mx-auto w-full">
      <div class="page-heading">
        <div>
          <div class="eyebrow"><span class="eyebrow-dot"></span> INTELIGENCIA ARTIFICIAL</div>
          <h1>Predicciones de demanda</h1>
          <p>Cuánto se venderá de cada producto, cuándo se agotaría y cuánto conviene pedir.</p>
        </div>
        <div class="horizonte">
          <label for="hz">Horizonte</label>
          <select id="hz" class="products-select" (change)="onHorizonte($event)">
            @for (d of horizontes; track d) {
              <option [value]="d" [selected]="d === horizonte()">{{ d }} días</option>
            }
          </select>
          <button class="icon-button" aria-label="Recalcular" title="Recalcular" (click)="load()">
            <svg lucideRefreshCw [size]="16"></svg>
          </button>
        </div>
      </div>

      @switch (state()) {
        @case ('loading') {
          <section class="panel products-empty">Calculando pronósticos…</section>
        }
        @case ('error') {
          <section class="panel products-empty products-error" role="alert">
            <strong>No se pudieron calcular las predicciones</strong>
            <span>{{ loadError() }}</span>
            <button class="primary-button" (click)="load()">Reintentar</button>
          </section>
        }
        @default {
          @if (resumen(); as r) {
            @if (r.kpis.productosAnalizados === 0) {
              <section class="panel products-empty">
                Aún no hay historial suficiente para pronosticar. Se necesitan al menos 28 días de ventas por producto.
              </section>
            } @else {
              @if (r.diasDesdeCorte > 1) {
                <div class="notice">
                  La última venta registrada es del {{ r.fechaCorte | date: 'dd/MM/yyyy' }} ({{ r.diasDesdeCorte }} días atrás). El pronóstico se calcula con ese historial y
                  se proyecta desde hoy.
                </div>
              }

              <div class="kpis">
                <div class="kpi"><span>Productos analizados</span><strong>{{ r.kpis.productosAnalizados }}</strong>
                  @if (r.productosSinDatosSuficientes > 0) { <small>{{ r.productosSinDatosSuficientes }} sin historial suficiente</small> }
                </div>
                <div class="kpi"><span>Podrían agotarse</span><strong [class.rojo]="r.kpis.enRiesgo > 0">{{ r.kpis.enRiesgo }}</strong><small>{{ r.kpis.criticos }} críticos (≤ 7 días)</small></div>
                <div class="kpi"><span>En sobrestock</span><strong [class.naranja]="r.kpis.sobrestock > 0">{{ r.kpis.sobrestock }}</strong><small>Más de 90 días de cobertura</small></div>
                <div class="kpi"><span>Demanda prevista ({{ r.horizonte }} d)</span><strong>{{ r.kpis.demandaTotalPrevista | number: '1.0-0' }}</strong>
                  <small>{{ cambioDemanda() }}</small>
                </div>
                <div class="kpi"><span>Precisión del modelo</span>
                  <strong>{{ r.kpis.precisionPromedioPct !== null ? (r.kpis.precisionPromedioPct | number: '1.0-0') + ' %' : '—' }}</strong>
                  <small>Retrospectiva de 4 semanas</small>
                </div>
              </div>

              @if (detalle(); as d) {
                <section class="panel detalle">
                  <div class="detalle-cab">
                    <div>
                      <h2>{{ d.resumen.producto }}</h2>
                      <small>{{ d.resumen.sku }} · {{ d.resumen.categoria }}</small>
                    </div>
                    <div class="mini">
                      <div><span>Stock actual</span><strong>{{ d.resumen.stock | number: '1.0-2' }}</strong></div>
                      <div><span>Demanda prevista</span><strong>{{ d.resumen.demandaPrevista | number: '1.0-1' }}</strong></div>
                      <div><span>Se agota</span><strong>{{ d.resumen.fechaQuiebre ? (d.resumen.fechaQuiebre | date: 'dd/MM') : 'No en el período' }}</strong></div>
                      <div><span>Pedir</span><strong>{{ d.resumen.sugerido > 0 ? (d.resumen.sugerido | number: '1.0-0') : '—' }}</strong></div>
                    </div>
                  </div>
                  <div class="detalle-grid">
                    <div>
                      <h3>Ventas de los últimos 60 días y proyección</h3>
                      <app-forecast-chart [historial]="d.historial" [pronostico]="d.pronostico" />
                    </div>
                    <div>
                      <h3>Qué días se vende más (índice, 1.0 = día promedio)</h3>
                      <app-bar-chart [items]="patron()" [height]="230" [width]="420" [reference]="1" ariaLabel="Índice de ventas por día de la semana" />
                    </div>
                  </div>
                </section>
              } @else if (detalleCargando()) {
                <section class="panel products-empty">Cargando detalle…</section>
              }

              <section class="panel products-panel">
                <div class="products-toolbar">
                  <label class="products-search">
                    <input type="search" placeholder="Buscar por producto o SKU…" [value]="search()" (input)="onSearch($event)" />
                  </label>
                  <select class="products-select" aria-label="Estado" (change)="onNivel($event)">
                    <option value="">Todos los estados</option>
                    <option value="critico">Crítico</option>
                    <option value="atencion">Atención</option>
                    <option value="normal">Normal</option>
                    <option value="sobrestock">Sobrestock</option>
                  </select>
                  <span class="products-count">{{ filtradas().length }} de {{ r.productos.length }}</span>
                </div>

                @if (filtradas().length === 0) {
                  <div class="products-empty">Ningún producto coincide con los filtros.</div>
                } @else {
                  <div class="table-scroll">
                    <table class="products-table">
                      <thead>
                        <tr>
                          <th>Producto</th>
                          <th class="num">Stock</th>
                          <th class="num">Demanda prevista</th>
                          <th class="num">Cobertura</th>
                          <th>Se agota</th>
                          <th>Estado</th>
                          <th class="num">Pedir</th>
                          <th class="num">Tendencia/sem.</th>
                          <th class="num">Precisión</th>
                        </tr>
                      </thead>
                      <tbody>
                        @for (p of filtradas(); track p.productoId) {
                          <tr [class.sel]="p.productoId === seleccionado()">
                            <td>
                              <button class="link" (click)="seleccionar(p)" [attr.aria-label]="'Ver pronóstico de ' + p.producto">{{ p.producto }}</button>
                              <small>{{ p.sku }} · {{ p.categoria }}</small>
                            </td>
                            <td class="num">{{ p.stock | number: '1.0-2' }}</td>
                            <td class="num">{{ p.demandaPrevista | number: '1.0-1' }} <small>{{ p.promedioDiario | number: '1.0-1' }}/día</small></td>
                            <td class="num">{{ p.coberturaDias !== null ? (p.coberturaDias | number: '1.0-1') + ' d' : '—' }}</td>
                            <td>{{ p.fechaQuiebre ? (p.fechaQuiebre | date: 'dd/MM/yyyy') : '—' }}</td>
                            <td><span [class]="'estado estado-' + p.nivel">{{ etiqueta[p.nivel] }}</span></td>
                            <td class="num">{{ p.sugerido > 0 ? (p.sugerido | number: '1.0-0') : '—' }}</td>
                            <td class="num" [class.tend-up]="p.tendenciaSemanalPct > 0.5" [class.tend-down]="p.tendenciaSemanalPct < -0.5">
                              {{ p.tendenciaSemanalPct > 0 ? '+' : '' }}{{ p.tendenciaSemanalPct | number: '1.0-1' }} %
                            </td>
                            <td class="num">{{ p.precisionPct !== null ? (p.precisionPct | number: '1.0-0') + ' %' : '—' }}</td>
                          </tr>
                        }
                      </tbody>
                    </table>
                  </div>
                }
              </section>

              <div class="ia">
                <app-ia-analisis
                  titulo="Interpretación con IA"
                  descripcion="La IA explica qué productos se agotarían primero, cuánto pedir y qué tendencias importan, a partir de las cifras de arriba."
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
  `,
})
export class PrediccionesPage implements OnInit {
  private readonly api = inject(PrediccionesService);

  protected readonly horizontes = [7, 14, 21, 30];
  protected readonly etiqueta = ETIQUETA;

  protected readonly horizonte = signal(14);
  protected readonly state = signal<LoadState>('loading');
  protected readonly loadError = signal('');
  protected readonly resumen = signal<ResumenPredicciones | null>(null);
  protected readonly search = signal('');
  protected readonly nivel = signal<NivelRiesgo | ''>('');

  protected readonly seleccionado = signal<number | null>(null);
  protected readonly detalle = signal<DetallePronostico | null>(null);
  protected readonly detalleCargando = signal(false);

  protected readonly estadoIA = signal<EstadoIA>('vacio');
  protected readonly analisis = signal<AnalisisIA | null>(null);
  protected readonly errorIA = signal('');
  protected readonly avisoIA = signal('');

  protected readonly filtradas = computed(() => {
    const q = this.search().trim().toLowerCase();
    const nivel = this.nivel();
    return (this.resumen()?.productos ?? []).filter(
      (p) => (!nivel || p.nivel === nivel) && (!q || p.producto.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)),
    );
  });

  protected readonly cambioDemanda = computed(() => {
    const k = this.resumen()?.kpis;
    if (!k || k.demandaTotalPeriodoAnterior <= 0) return 'Sin período anterior para comparar';
    const pct = ((k.demandaTotalPrevista - k.demandaTotalPeriodoAnterior) / k.demandaTotalPeriodoAnterior) * 100;
    return `${pct >= 0 ? '+' : ''}${pct.toFixed(1)} % vs. los ${this.resumen()!.horizonte} días anteriores`;
  });

  protected readonly patron = computed<BarItem[]>(() => {
    const dias = this.detalle()?.patronSemanal ?? [];
    const maximo = Math.max(...dias.map((d) => d.indice), 0);
    return dias.map((d) => ({
      label: d.dia.slice(0, 3),
      value: d.indice,
      highlight: d.indice === maximo,
      tip: `${d.dia}: índice ${d.indice} (~${d.promedioUnidades} uds, ${d.participacionPct} % de la semana)`,
    }));
  });

  ngOnInit(): void {
    this.load();
  }

  protected load(): void {
    this.state.set('loading');
    this.api.resumen(this.horizonte()).subscribe({
      next: (r) => {
        this.resumen.set(r);
        this.state.set('ready');
        // Se conserva el producto elegido si sigue en la lista; si no, el primero.
        const actual = r.productos.find((p) => p.productoId === this.seleccionado()) ?? r.productos[0];
        if (actual) this.seleccionar(actual);
        else this.detalle.set(null);
      },
      error: (err) => {
        this.loadError.set(apiErrorMessage(err, 'No se pudieron calcular las predicciones.'));
        this.state.set('error');
      },
    });
  }

  protected seleccionar(p: ProductoPronostico): void {
    this.seleccionado.set(p.productoId);
    this.detalleCargando.set(true);
    this.api.detalle(p.productoId, this.horizonte()).subscribe({
      next: (d) => {
        // Evita pintar una respuesta vieja si el usuario ya eligió otro producto.
        if (this.seleccionado() !== p.productoId) return;
        this.detalle.set(d);
        this.detalleCargando.set(false);
      },
      error: () => {
        if (this.seleccionado() === p.productoId) {
          this.detalle.set(null);
          this.detalleCargando.set(false);
        }
      },
    });
  }

  protected onHorizonte(e: Event): void {
    this.horizonte.set(Number((e.target as HTMLSelectElement).value));
    // El análisis de IA corresponde al horizonte anterior: se descarta.
    this.analisis.set(null);
    this.estadoIA.set('vacio');
    this.avisoIA.set('');
    this.load();
  }

  protected onSearch(e: Event): void {
    this.search.set((e.target as HTMLInputElement).value);
  }

  protected onNivel(e: Event): void {
    this.nivel.set((e.target as HTMLSelectElement).value as NivelRiesgo | '');
  }

  protected analizar(): void {
    this.estadoIA.set('generando');
    this.avisoIA.set('');
    this.api.analizarPredicciones(this.horizonte()).subscribe({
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
