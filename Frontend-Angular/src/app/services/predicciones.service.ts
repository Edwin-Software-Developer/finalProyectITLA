import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from './api';
import { InformeIA } from './reportes.service';

// ---------- Predicciones por producto ----------

export type NivelRiesgo = 'critico' | 'atencion' | 'normal' | 'sobrestock';

export interface ProductoPronostico {
  productoId: number;
  producto: string;
  sku: string;
  categoria: string;
  stock: number;
  demandaPrevista: number;
  promedioDiario: number;
  coberturaDias: number | null;
  fechaQuiebre: string | null;
  nivel: NivelRiesgo;
  sugerido: number;
  tendenciaSemanalPct: number;
  precisionPct: number | null;
}

export interface KpisPredicciones {
  productosAnalizados: number;
  enRiesgo: number;
  criticos: number;
  sobrestock: number;
  demandaTotalPrevista: number;
  demandaTotalPeriodoAnterior: number;
  precisionPromedioPct: number | null;
}

export interface ResumenPredicciones {
  generadoEn: string;
  fechaCorte: string;
  diasDesdeCorte: number;
  horizonte: number;
  kpis: KpisPredicciones;
  productos: ProductoPronostico[];
  productosSinDatosSuficientes: number;
}

export interface PuntoHistorial {
  fecha: string;
  unidades: number;
}

export interface PuntoPronostico {
  fecha: string;
  prevista: number;
  inferior: number;
  superior: number;
}

export interface DiaPatron {
  dia: string;
  indice: number;
  promedioUnidades: number;
  participacionPct: number;
}

export interface DetallePronostico {
  resumen: ProductoPronostico;
  historial: PuntoHistorial[];
  pronostico: PuntoPronostico[];
  patronSemanal: DiaPatron[];
}

// ---------- Análisis de demanda ----------

export interface SemanaDemanda {
  desde: string;
  unidades: number;
}

export interface VariacionItem {
  nombre: string;
  sku: string | null;
  anterior: number;
  actual: number;
  variacionPct: number | null;
}

export interface ItemAbc {
  producto: string;
  sku: string;
  unidades: number;
  porcentajeAcumulado: number;
  clase: 'A' | 'B' | 'C';
}

export interface ItemIrregular {
  producto: string;
  sku: string;
  coeficienteVariacion: number;
  promedioSemanal: number;
}

export interface AnalisisDemanda {
  generadoEn: string;
  fechaCorte: string;
  diasDesdeCorte: number;
  semanas: SemanaDemanda[];
  patronSemanal: DiaPatron[];
  categorias: VariacionItem[];
  crecimiento: VariacionItem[];
  descenso: VariacionItem[];
  abc: { claseA: number; claseB: number; claseC: number; porcentajeUnidadesA: number; principales: ItemAbc[] };
  irregulares: ItemIrregular[];
  unidadesUltimos28Dias: number;
  variacionUnidades28DiasPct: number | null;
  pronosticoProximos14Dias: number;
  unidadesUltimos14Dias: number;
  cambioPronosticoPct: number | null;
}

// ---------- Interpretación con IA ----------

export interface AnalisisIA {
  generadoEn: string;
  modelo: string;
  simulado: boolean;
  informe: InformeIA;
}

@Injectable({ providedIn: 'root' })
export class PrediccionesService {
  private readonly http = inject(HttpClient);

  resumen(horizonte: number): Observable<ResumenPredicciones> {
    return this.http.get<ResumenPredicciones>(`${API_URL}/api/predicciones/resumen`, {
      params: new HttpParams().set('horizonte', horizonte),
    });
  }

  detalle(productoId: number, horizonte: number): Observable<DetallePronostico> {
    return this.http.get<DetallePronostico>(`${API_URL}/api/predicciones/producto/${productoId}`, {
      params: new HttpParams().set('horizonte', horizonte),
    });
  }

  /** Recalcula en el servidor y pide a la IA que interprete el pronóstico (puede tardar ~15 s). */
  analizarPredicciones(horizonte: number): Observable<AnalisisIA> {
    return this.http.post<AnalisisIA>(`${API_URL}/api/predicciones/analisis-ia`, {}, {
      params: new HttpParams().set('horizonte', horizonte),
    });
  }

  demanda(): Observable<AnalisisDemanda> {
    return this.http.get<AnalisisDemanda>(`${API_URL}/api/demanda/analisis`);
  }

  analizarDemanda(): Observable<AnalisisIA> {
    return this.http.post<AnalisisIA>(`${API_URL}/api/demanda/analisis-ia`, {});
  }
}
