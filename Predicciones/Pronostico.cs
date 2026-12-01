namespace ControlStock.Predicciones
{
    public record PuntoPronostico(DateOnly Fecha, double Prevista, double Inferior, double Superior);

    public record ResultadoPronostico(
        IReadOnlyList<PuntoPronostico> Puntos,
        /// <summary>Índice por día de la semana (0 = domingo … 6 = sábado). 1.0 = día promedio.</summary>
        double[] FactorSemanal,
        double PromedioDiario,
        double TendenciaSemanalPct,
        /// <summary>100 − error ponderado (%) sobre totales semanales en una retrospectiva de 4 semanas.</summary>
        double? PrecisionPct,
        double? MaeDiario,
        int DiasHistorial);

    /// <summary>
    /// Pronóstico estadístico de demanda diaria: estacionalidad semanal multiplicativa + tendencia lineal
    /// amortiguada, con banda de confianza del 80 % a partir del error del ajuste. Sin dependencias externas:
    /// es determinista y reproducible (la IA solo interpreta sus resultados, no los calcula).
    /// </summary>
    public static class Pronostico
    {
        public const int MinDias = 28;
        private const int VentanaEstacional = 84;   // 12 semanas
        private const int VentanaTendencia = 56;    // 8 semanas
        private const double Amortiguacion = 0.97;  // la tendencia pierde fuerza a medida que se aleja
        private const double Z80 = 1.2816;

        private sealed record Ajuste(double[] Prevision, double Sigma, double[] Factor, double Pendiente, double MediaDesestacionalizada);

        /// <param name="serie">Unidades vendidas por día, en orden cronológico, terminando en <paramref name="ultimoDia"/>.</param>
        /// <param name="diasOmitidos">Días entre el último dato y hoy: se proyectan pero no se incluyen, para que el pronóstico empiece hoy.</param>
        public static ResultadoPronostico? Calcular(double[] serie, DateOnly ultimoDia, int horizonte, int diasOmitidos = 0)
        {
            if (serie.Length < MinDias || horizonte < 1) return null;

            var a = Ajustar(serie, ultimoDia, horizonte + diasOmitidos);
            var puntos = new List<PuntoPronostico>(horizonte);
            for (var h = diasOmitidos + 1; h <= horizonte + diasOmitidos; h++)
            {
                var prevista = a.Prevision[h - 1];
                var margen = Z80 * a.Sigma * (1 + 0.02 * h);
                puntos.Add(new PuntoPronostico(ultimoDia.AddDays(h), prevista, Math.Max(0, prevista - margen), prevista + margen));
            }

            var (precision, mae) = Retrospectiva(serie, ultimoDia);
            var tendencia = a.MediaDesestacionalizada > 0 ? a.Pendiente * 7 / a.MediaDesestacionalizada * 100 : 0;

            return new ResultadoPronostico(puntos, a.Factor, puntos.Average(p => p.Prevista), tendencia, precision, mae, serie.Length);
        }

        private static Ajuste Ajustar(double[] y, DateOnly ultimoDia, int horizonte)
        {
            var n = y.Length;
            DateOnly FechaDe(int i) => ultimoDia.AddDays(i - (n - 1));

            // 1) Estacionalidad semanal: ventas promedio de cada día de la semana frente al promedio general.
            var w = Math.Min(n, VentanaEstacional);
            var suma = new double[7];
            var cuenta = new int[7];
            double total = 0;
            for (var i = n - w; i < n; i++)
            {
                var d = (int)FechaDe(i).DayOfWeek;
                suma[d] += y[i];
                cuenta[d]++;
                total += y[i];
            }
            var media = total / w;
            var factor = new double[7];
            for (var d = 0; d < 7; d++)
                factor[d] = cuenta[d] > 0 && media > 0 ? suma[d] / cuenta[d] / media : 1;
            var promedioFactor = factor.Average();
            for (var d = 0; d < 7; d++)
                factor[d] = promedioFactor > 0 ? Math.Max(0.2, factor[d] / promedioFactor) : 1;

            // 2) Serie sin estacionalidad y tendencia lineal (mínimos cuadrados) sobre las últimas 8 semanas.
            var m = Math.Min(n, VentanaTendencia);
            var desest = new double[m];
            for (var j = 0; j < m; j++)
                desest[j] = y[n - m + j] / factor[(int)FechaDe(n - m + j).DayOfWeek];

            double mediaX = (m - 1) / 2.0, mediaY = desest.Average(), sxy = 0, sxx = 0;
            for (var j = 0; j < m; j++)
            {
                sxy += (j - mediaX) * (desest[j] - mediaY);
                sxx += (j - mediaX) * (j - mediaX);
            }
            var pendiente = sxx > 0 ? sxy / sxx : 0;
            var intercepto = mediaY - pendiente * mediaX;
            var nivelFinal = intercepto + pendiente * (m - 1);

            // 3) Error del ajuste → ancho de la banda.
            double ss = 0;
            for (var j = 0; j < m; j++)
            {
                var ajustado = (intercepto + pendiente * j) * factor[(int)FechaDe(n - m + j).DayOfWeek];
                var e = y[n - m + j] - ajustado;
                ss += e * e;
            }
            var sigma = m > 2 ? Math.Sqrt(ss / (m - 2)) : 0;

            // 4) Proyección: nivel + tendencia amortiguada, por el factor del día de la semana.
            var prevision = new double[horizonte];
            double acumuladoAmort = 0, potencia = 1;
            for (var h = 1; h <= horizonte; h++)
            {
                potencia *= Amortiguacion;
                acumuladoAmort += potencia;
                var baseNivel = Math.Max(0, nivelFinal + pendiente * acumuladoAmort);
                prevision[h - 1] = baseNivel * factor[(int)ultimoDia.AddDays(h).DayOfWeek];
            }

            return new Ajuste(prevision, sigma, factor, pendiente, mediaY);
        }

        /// <summary>
        /// Retrospectiva: cuatro orígenes (cada 7 días) donde se pronostican los siguientes 7 días con los
        /// datos disponibles entonces y se comparan con lo realmente vendido.
        /// </summary>
        private static (double? Precision, double? Mae) Retrospectiva(double[] serie, DateOnly ultimoDia)
        {
            var n = serie.Length;
            if (n < MinDias + 28) return (null, null);

            double errSemanal = 0, realSemanal = 0, errDiario = 0;
            var dias = 0;
            for (var corte = n - 28; corte <= n - 7; corte += 7)
            {
                var entrenamiento = serie[..corte];
                var a = Ajustar(entrenamiento, ultimoDia.AddDays(corte - n), 7);
                double previstaSem = 0, realSem = 0;
                for (var k = 0; k < 7; k++)
                {
                    var real = serie[corte + k];
                    previstaSem += a.Prevision[k];
                    realSem += real;
                    errDiario += Math.Abs(a.Prevision[k] - real);
                    dias++;
                }
                errSemanal += Math.Abs(previstaSem - realSem);
                realSemanal += realSem;
            }

            double? precision = realSemanal > 0 ? Math.Clamp(100 * (1 - errSemanal / realSemanal), 0, 100) : null;
            return (precision, errDiario / dias);
        }
    }
}
