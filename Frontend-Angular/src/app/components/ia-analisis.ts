import { DatePipe } from '@angular/common';
import { Component, input, output } from '@angular/core';
import { LucideSparkles } from '@lucide/angular';
import { AnalisisIA } from '../services/predicciones.service';

export type EstadoIA = 'vacio' | 'generando' | 'listo' | 'error';

/** Panel "Interpretación con IA": botón, estados y redacción (resumen, hallazgos, recomendaciones). */
@Component({
  selector: 'app-ia-analisis',
  imports: [DatePipe, LucideSparkles],
  styles: `
    :host { display: block; }
    .panel { padding: 22px 24px; }
    .cabecera { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
    .cabecera h2 { margin: 0; font-size: 17px; color: var(--ink); display: flex; align-items: center; gap: 8px; }
    .cabecera p { margin: 4px 0 0; color: var(--muted); font-size: 13px; }
    button:disabled { opacity: 0.6; cursor: progress; }
    .notice { margin-top: 14px; padding: 12px 16px; border-radius: 10px; font-size: 14px; background: color-mix(in srgb, #eef4ff var(--tint), var(--surface)); color: color-mix(in srgb, #1e3a8a, white var(--lift)); }
    .notice-error { background: color-mix(in srgb, #fef2f2 var(--tint), var(--surface)); color: color-mix(in srgb, #991b1b, white var(--lift)); }
    .estado { margin-top: 14px; padding: 26px 12px; text-align: center; color: var(--muted); font-size: 14px; }
    h3 { margin: 20px 0 8px; font-size: 14px; color: var(--ink); }
    .titulo { margin: 18px 0 0; font-size: 18px; color: var(--ink); }
    .meta { color: var(--muted); }
    .texto { line-height: 1.6; color: var(--ink); margin: 0; }
    .lista { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 10px; line-height: 1.5; color: var(--ink); }
    .tag { display: inline-block; margin-right: 6px; padding: 1px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; text-transform: uppercase; background: color-mix(in srgb, #eef2f7 var(--tint), var(--surface)); color: color-mix(in srgb, #475569, white var(--lift)); }
    .tag-quiebre, .tag-alta { background: color-mix(in srgb, #fee2e2 var(--tint), var(--surface)); color: color-mix(in srgb, #b91c1c, white var(--lift)); }
    .tag-sobrestock, .tag-media { background: color-mix(in srgb, #fef3c7 var(--tint), var(--surface)); color: color-mix(in srgb, #b45309, white var(--lift)); }
    .tag-rotacion, .tag-estacionalidad { background: color-mix(in srgb, #e0f2fe var(--tint), var(--surface)); color: color-mix(in srgb, #0369a1, white var(--lift)); }
    .tag-tendencia { background: color-mix(in srgb, #ede9fe var(--tint), var(--surface)); color: color-mix(in srgb, #6d28d9, white var(--lift)); }
    .tag-baja { background: color-mix(in srgb, #dcfce7 var(--tint), var(--surface)); color: color-mix(in srgb, #15803d, white var(--lift)); }
    .pie { margin-top: 18px; font-size: 12px; color: var(--muted); }
  `,
  template: `
    <section class="panel">
      <div class="cabecera">
        <div>
          <h2><svg lucideSparkles [size]="18" [strokeWidth]="2.2"></svg> {{ titulo() }}</h2>
          <p>{{ descripcion() }}</p>
        </div>
        <button class="primary-button" [disabled]="estado() === 'generando'" (click)="generar.emit()">
          <svg lucideSparkles [size]="16" [strokeWidth]="2.3"></svg>
          {{ estado() === 'generando' ? 'Analizando…' : analisis() ? 'Volver a analizar' : 'Analizar con IA' }}
        </button>
      </div>

      @if (aviso(); as a) {
        <div class="notice notice-error" role="alert">{{ a }}</div>
      }

      @switch (estado()) {
        @case ('generando') {
          <div class="estado" role="status">La IA está interpretando los datos. Puede tardar unos 15 segundos…</div>
        }
        @case ('error') {
          <div class="estado" role="alert">{{ error() }}</div>
        }
        @case ('listo') {
          @if (analisis(); as a) {
            @if (a.simulado) {
              <div class="notice">Contenido simulado: el backend no tiene configurado el token de Replicate, así que el texto no lo redactó una IA.</div>
            }
            <h3 class="titulo">{{ a.informe.titulo }}</h3>
            <small class="meta">{{ a.generadoEn | date: 'dd/MM/yyyy HH:mm' }} · {{ a.simulado ? 'simulado' : 'modelo ' + a.modelo }}</small>

            <h3>Resumen</h3>
            <p class="texto">{{ a.informe.resumen_ejecutivo }}</p>

            <h3>Hallazgos</h3>
            <ul class="lista">
              @for (h of a.informe.hallazgos; track $index) {
                <li>
                  <span [class]="'tag tag-' + h.tipo">{{ h.tipo }}</span>
                  @if (h.producto) { <strong>{{ h.producto }}: </strong> }
                  {{ h.detalle }}
                </li>
              }
            </ul>

            <h3>Recomendaciones</h3>
            <ol class="lista">
              @for (r of a.informe.recomendaciones; track $index) {
                <li><span [class]="'tag tag-' + r.prioridad">{{ r.prioridad }}</span> {{ r.accion }}</li>
              }
            </ol>
            <p class="pie">La IA solo redacta e interpreta las cifras calculadas arriba; los pronósticos son estimaciones, no garantías.</p>
          }
        }
        @default {
          <div class="estado">Pulsa <strong>Analizar con IA</strong> para obtener una explicación en lenguaje claro y acciones recomendadas.</div>
        }
      }
    </section>
  `,
})
export class IaAnalisis {
  readonly titulo = input('Interpretación con IA');
  readonly descripcion = input('');
  readonly estado = input<EstadoIA>('vacio');
  readonly analisis = input<AnalisisIA | null>(null);
  readonly error = input('');
  /** Error que no reemplaza un análisis ya mostrado. */
  readonly aviso = input('');
  readonly generar = output<void>();
}
