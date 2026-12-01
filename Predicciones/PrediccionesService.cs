using Dapper;
using Microsoft.Data.SqlClient;

namespace ControlStock.Predicciones
{
    /// <summary>
    /// Arma, solo con consultas de lectura, los pronósticos de demanda y el análisis histórico.
    /// Todas las cifras salen de aquí; la IA únicamente las interpreta.
    /// </summary>
    public class PrediccionesService
    {
        public const int HorizonteMin = 7;
        public const int HorizonteMax = 30;

        private const int DiasHistorial = 182;       // 26 semanas
        private const int DiasDetalle = 60;
        private const int UtcOffsetHoras = -4;       // República Dominicana (sin horario de verano)
        private static readonly string[] NombresDia = { "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo" };

        private readonly string _connectionString;

        public PrediccionesService(IConfiguration configuration)
        {
            _connectionString = configuration.GetConnectionString("ConexionSQL")
                ?? throw new InvalidOperationException("Falta la cadena de conexión 'ConexionSQL'.");
        }

        // ------------------------------------------------------------------ carga de datos

        private sealed record Meta(int Id, string Nombre, string Sku, string Categoria, decimal Stock, decimal Seguridad);

        private sealed class Carga
        {
            public bool HayVentas;
            public DateOnly Corte;
            public int DiasDesdeCorte;
            /// <summary>Días sin datos entre el corte y ayer (el pronóstico se salta esos días y empieza hoy).</summary>
            public int DiasOmitidos => Math.Clamp(DiasDesdeCorte - 1, 0, 60);
            public List<Meta> Metas = new();
            /// <summary>Unidades por día (cronológico, terminando en <see cref="Corte"/>, rellenado con ceros).</summary>
            public Dictionary<int, double[]> Series = new();
        }

        private sealed class FilaSerie { public int ProductoId { get; set; } public DateTime Dia { get; set; } public decimal Unidades { get; set; } }

        private async Task<Carga> CargarAsync(CancellationToken ct)
        {
            await using var cn = new SqlConnection(_connectionString);
            await cn.OpenAsync(ct);

            var carga = new Carga();
            var hoy = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(UtcOffsetHoras));

            // Fecha de corte: la última venta registrada (máximo, ayer): el día de hoy está incompleto y, si el
            // negocio dejó de vender unos días, proyectar desde "hoy" metería ceros que no son demanda real.
            var ultima = await cn.ExecuteScalarAsync<DateTime?>(new CommandDefinition(@"
                SELECT MAX(CAST(DATEADD(HOUR, @off, fecha) AS date)) FROM VENTAS
                WHERE estado NOT IN (N'Anulada', N'Cancelada');", new { off = UtcOffsetHoras }, cancellationToken: ct));
            if (ultima is null) return carga;

            carga.HayVentas = true;
            var maxVenta = DateOnly.FromDateTime(ultima.Value);
            carga.Corte = maxVenta < hoy ? maxVenta : hoy.AddDays(-1);
            carga.DiasDesdeCorte = hoy.DayNumber - carga.Corte.DayNumber;
            var desde = carga.Corte.AddDays(-(DiasHistorial - 1));

            var filas = await cn.QueryAsync<FilaSerie>(new CommandDefinition(@"
                SELECT d.producto_id AS ProductoId, CAST(DATEADD(HOUR, @off, ve.fecha) AS date) AS Dia, SUM(d.cantidad) AS Unidades
                FROM DETALLE_VENTAS d
                INNER JOIN VENTAS ve ON ve.venta_id = d.venta_id
                WHERE ve.estado NOT IN (N'Anulada', N'Cancelada')
                  AND CAST(DATEADD(HOUR, @off, ve.fecha) AS date) BETWEEN @desde AND @corte
                GROUP BY d.producto_id, CAST(DATEADD(HOUR, @off, ve.fecha) AS date);",
                new { off = UtcOffsetHoras, desde = desde.ToDateTime(TimeOnly.MinValue), corte = carga.Corte.ToDateTime(TimeOnly.MinValue) },
                cancellationToken: ct));

            foreach (var f in filas)
            {
                if (!carga.Series.TryGetValue(f.ProductoId, out var serie))
                    carga.Series[f.ProductoId] = serie = new double[DiasHistorial];
                var idx = DateOnly.FromDateTime(f.Dia).DayNumber - desde.DayNumber;
                if (idx >= 0 && idx < DiasHistorial) serie[idx] += (double)f.Unidades;
            }

            carga.Metas = (await cn.QueryAsync<Meta>(new CommandDefinition(@"
                SELECT p.producto_id AS Id, p.nombre AS Nombre, p.sku AS Sku,
                       ISNULL(c.nombre, N'Sin categoría') AS Categoria,
                       ISNULL(s.Stock, 0) AS Stock, ISNULL(r.Seguridad, 0) AS Seguridad
                FROM PRODUCTOS p
                LEFT JOIN CATEGORIAS c ON c.categoria_id = p.categoria_id
                LEFT JOIN (SELECT producto_id, SUM(cantidad_actual) AS Stock FROM INVENTARIO GROUP BY producto_id) s
                       ON s.producto_id = p.producto_id
                LEFT JOIN (SELECT producto_id, SUM(stock_seguridad) AS Seguridad FROM REGLAS_REPOSICION GROUP BY producto_id) r
                       ON r.producto_id = p.producto_id
                WHERE p.activo = 1
                ORDER BY p.nombre;", cancellationToken: ct))).ToList();

            return carga;
        }

        /// <summary>Quita los ceros iniciales: antes de la primera venta el producto aún no se vendía.</summary>
        private static double[] Recortar(double[] serie)
        {
            var inicio = Array.FindIndex(serie, v => v > 0);
            return inicio <= 0 ? serie : serie[inicio..];
        }

        // ------------------------------------------------------------------ predicciones

        public static int NormalizarHorizonte(int horizonte) => Math.Clamp(horizonte, HorizonteMin, HorizonteMax);

        public async Task<ResumenPredicciones> ResumenAsync(int horizonte, CancellationToken ct = default)
        {
            horizonte = NormalizarHorizonte(horizonte);
            var c = await CargarAsync(ct);
            var vacio = new KpisPredicciones(0, 0, 0, 0, 0, 0, null);
            if (!c.HayVentas)
                return new ResumenPredicciones(DateTime.UtcNow, default, 0, horizonte, vacio, Array.Empty<ProductoPronostico>(), 0);

            var filas = new List<ProductoPronostico>();
            var sinDatos = 0;
            double periodoAnterior = 0;

            foreach (var meta in c.Metas)
            {
                if (!c.Series.TryGetValue(meta.Id, out var serie)) { sinDatos++; continue; }
                var r = Pronostico.Calcular(Recortar(serie), c.Corte, horizonte, c.DiasOmitidos);
                if (r is null) { sinDatos++; continue; }
                filas.Add(Construir(meta, r, horizonte));
                periodoAnterior += serie.TakeLast(horizonte).Sum();
            }

            static int Rango(string nivel) => nivel switch { "critico" => 0, "atencion" => 1, "sobrestock" => 2, _ => 3 };
            filas = filas
                .OrderBy(f => Rango(f.Nivel))
                .ThenBy(f => f.CoberturaDias ?? double.MaxValue)
                .ThenBy(f => f.Producto)
                .ToList();

            var precisiones = filas.Where(f => f.PrecisionPct.HasValue).Select(f => f.PrecisionPct!.Value).ToList();
            var kpis = new KpisPredicciones(
                filas.Count,
                filas.Count(f => f.Nivel is "critico" or "atencion"),
                filas.Count(f => f.Nivel == "critico"),
                filas.Count(f => f.Nivel == "sobrestock"),
                Math.Round(filas.Sum(f => f.DemandaPrevista), 1),
                Math.Round(periodoAnterior, 1),
                precisiones.Count > 0 ? Math.Round(precisiones.Average(), 1) : null);

            return new ResumenPredicciones(DateTime.UtcNow, c.Corte, c.DiasDesdeCorte, horizonte, kpis, filas, sinDatos);
        }

        public async Task<DetallePronostico?> DetalleAsync(int productoId, int horizonte, CancellationToken ct = default)
        {
            horizonte = NormalizarHorizonte(horizonte);
            var c = await CargarAsync(ct);
            var meta = c.Metas.FirstOrDefault(m => m.Id == productoId);
            if (meta is null || !c.Series.TryGetValue(productoId, out var serie)) return null;

            var r = Pronostico.Calcular(Recortar(serie), c.Corte, horizonte, c.DiasOmitidos);
            if (r is null) return null;

            var historial = new List<PuntoHistorial>();
            for (var i = DiasHistorial - DiasDetalle; i < DiasHistorial; i++)
                historial.Add(new PuntoHistorial(c.Corte.AddDays(i - (DiasHistorial - 1)), serie[i]));

            var puntos = r.Puntos.Select(p => new PuntoPronostico(p.Fecha, Math.Round(p.Prevista, 2), Math.Round(p.Inferior, 2), Math.Round(p.Superior, 2))).ToList();
            return new DetallePronostico(Construir(meta, r, horizonte), historial, puntos, PatronDesdeFactores(r.FactorSemanal, r.PromedioDiario));
        }

        private static ProductoPronostico Construir(Meta m, ResultadoPronostico r, int horizonte)
        {
            var demanda = r.Puntos.Sum(p => p.Prevista);
            var promedio = demanda / horizonte;
            var stock = (double)m.Stock;

            DateOnly? quiebre = null;
            double acumulado = 0;
            foreach (var p in r.Puntos)
            {
                acumulado += p.Prevista;
                if (acumulado > stock) { quiebre = p.Fecha; break; }
            }

            double? cobertura = promedio > 0.0001 ? stock / promedio : null;
            string nivel;
            if (stock <= 0 && demanda > 0) nivel = "critico";
            else if (cobertura is null) nivel = stock > 0 ? "sobrestock" : "normal";   // hay stock y no se espera demanda
            else if (cobertura <= 7) nivel = "critico";
            else if (cobertura < horizonte) nivel = "atencion";
            else if (cobertura > 90) nivel = "sobrestock";
            else nivel = "normal";

            var sugerido = nivel is "critico" or "atencion"
                ? (decimal)Math.Ceiling(Math.Max(0, demanda + (double)m.Seguridad - stock))
                : 0m;

            return new ProductoPronostico(
                m.Id, m.Nombre, m.Sku, m.Categoria, m.Stock,
                Math.Round(demanda, 1), Math.Round(promedio, 2),
                cobertura is null ? null : Math.Round(cobertura.Value, 1),
                quiebre, nivel, sugerido,
                Math.Round(r.TendenciaSemanalPct, 1),
                r.PrecisionPct is null ? null : Math.Round(r.PrecisionPct.Value, 1));
        }

        /// <summary>De los factores (domingo = 0) a una lista lunes → domingo con el promedio esperado de cada día.</summary>
        private static List<DiaPatron> PatronDesdeFactores(double[] factor, double promedioDiario)
        {
            var lista = new List<DiaPatron>();
            for (var i = 0; i < 7; i++)
            {
                var dow = (i + 1) % 7; // lunes = 1 … domingo = 0
                lista.Add(new DiaPatron(NombresDia[i], Math.Round(factor[dow], 2), Math.Round(factor[dow] * promedioDiario, 2), Math.Round(factor[dow] / factor.Sum() * 100, 1)));
            }
            return lista;
        }

        // ------------------------------------------------------------------ análisis de demanda

        public async Task<AnalisisDemanda> AnalisisAsync(CancellationToken ct = default)
        {
            var c = await CargarAsync(ct);
            var abcVacio = new ResumenAbc(0, 0, 0, 0, Array.Empty<ItemAbc>());
            if (!c.HayVentas)
                return new AnalisisDemanda(DateTime.UtcNow, default, 0, Array.Empty<SemanaDemanda>(), Array.Empty<DiaPatron>(),
                    Array.Empty<VariacionItem>(), Array.Empty<VariacionItem>(), Array.Empty<VariacionItem>(), abcVacio,
                    Array.Empty<ItemIrregular>(), 0, null, 0, 0, null);

            const int n = DiasHistorial;
            var porId = c.Metas.ToDictionary(m => m.Id);
            var series = c.Series.Where(kv => porId.ContainsKey(kv.Key)).ToList();

            double Suma(double[] s, int desde, int hasta) { double t = 0; for (var i = desde; i < hasta; i++) t += s[i]; return t; }
            static double? Variacion(double anterior, double actual) => anterior > 0 ? Math.Round((actual - anterior) / anterior * 100, 1) : null;

            // Semanas (26 bloques de 7 días terminando en la fecha de corte)
            var total = new double[n];
            foreach (var (_, s) in series) for (var i = 0; i < n; i++) total[i] += s[i];
            var semanas = new List<SemanaDemanda>();
            for (var b = 0; b < n / 7; b++)
                semanas.Add(new SemanaDemanda(c.Corte.AddDays(b * 7 - (n - 1)), Math.Round(Suma(total, b * 7, b * 7 + 7), 1)));

            // Patrón por día de la semana (últimas 12 semanas)
            var porDow = new double[7];
            for (var i = n - 84; i < n; i++) porDow[(int)c.Corte.AddDays(i - (n - 1)).DayOfWeek] += total[i];
            var promedioDow = porDow.Average();
            var patron = new List<DiaPatron>();
            for (var i = 0; i < 7; i++)
            {
                var dow = (i + 1) % 7;
                patron.Add(new DiaPatron(NombresDia[i], promedioDow > 0 ? Math.Round(porDow[dow] / promedioDow, 2) : 1, Math.Round(porDow[dow] / 12, 1), porDow.Sum() > 0 ? Math.Round(porDow[dow] / porDow.Sum() * 100, 1) : 0));
            }

            // Variación de los últimos 28 días frente a los 28 anteriores: categorías y productos
            var ultimos28 = Suma(total, n - 28, n);
            var previos28 = Suma(total, n - 56, n - 28);

            var categorias = series
                .GroupBy(kv => porId[kv.Key].Categoria)
                .Select(g => new { Nombre = g.Key, Ant = g.Sum(kv => Suma(kv.Value, n - 56, n - 28)), Act = g.Sum(kv => Suma(kv.Value, n - 28, n)) })
                .Where(x => x.Ant + x.Act > 0)
                .OrderByDescending(x => x.Act)
                .Select(x => new VariacionItem(x.Nombre, null, Math.Round(x.Ant, 1), Math.Round(x.Act, 1), Variacion(x.Ant, x.Act)))
                .ToList();

            var productos = series
                .Select(kv => new { Meta = porId[kv.Key], Ant = Suma(kv.Value, n - 56, n - 28), Act = Suma(kv.Value, n - 28, n) })
                .Where(x => x.Ant > 0 && x.Ant + x.Act >= 20)
                .Select(x => new VariacionItem(x.Meta.Nombre, x.Meta.Sku, Math.Round(x.Ant, 1), Math.Round(x.Act, 1), Variacion(x.Ant, x.Act)))
                .ToList();
            var crecimiento = productos.Where(p => p.VariacionPct > 0).OrderByDescending(p => p.VariacionPct).Take(5).ToList();
            var descenso = productos.Where(p => p.VariacionPct < 0).OrderBy(p => p.VariacionPct).Take(5).ToList();

            // Clasificación ABC por unidades de los últimos 90 días
            var ranking = series
                .Select(kv => new { Meta = porId[kv.Key], U = Suma(kv.Value, n - 90, n) })
                .Where(x => x.U > 0)
                .OrderByDescending(x => x.U)
                .ToList();
            var totalU = ranking.Sum(x => x.U);
            var items = new List<ItemAbc>();
            double acum = 0;
            foreach (var x in ranking)
            {
                var antes = totalU > 0 ? acum / totalU : 0;
                acum += x.U;
                var clase = antes < 0.80 ? "A" : antes < 0.95 ? "B" : "C"; // A: los que construyen el primer 80 %
                items.Add(new ItemAbc(x.Meta.Nombre, x.Meta.Sku, Math.Round(x.U, 1), Math.Round(acum / totalU * 100, 1), clase));
            }
            var abc = new ResumenAbc(
                items.Count(i => i.Clase == "A"), items.Count(i => i.Clase == "B"), items.Count(i => i.Clase == "C"),
                totalU > 0 ? Math.Round(items.Where(i => i.Clase == "A").Sum(i => i.Unidades) / totalU * 100, 1) : 0,
                items.Take(10).ToList());

            // Demanda irregular: coeficiente de variación del volumen semanal (últimas 12 semanas)
            var irregulares = new List<ItemIrregular>();
            foreach (var (id, s) in series)
            {
                var sem = Enumerable.Range(0, 12).Select(b => Suma(s, n - 84 + b * 7, n - 84 + b * 7 + 7)).ToArray();
                var media = sem.Average();
                if (media < 3) continue;
                var cv = Math.Sqrt(sem.Sum(v => (v - media) * (v - media)) / sem.Length) / media;
                irregulares.Add(new ItemIrregular(porId[id].Nombre, porId[id].Sku, Math.Round(cv, 2), Math.Round(media, 1)));
            }
            var topIrregulares = irregulares.OrderByDescending(i => i.CoeficienteVariacion).Take(5).Where(i => i.CoeficienteVariacion >= 0.5).ToList();

            // Demanda proyectada próximos 14 días frente a los 14 anteriores (solo productos con pronóstico)
            double pron14 = 0, real14 = 0;
            foreach (var (id, s) in series)
            {
                var r = Pronostico.Calcular(Recortar(s), c.Corte, 14, c.DiasOmitidos);
                if (r is null) continue;
                pron14 += r.Puntos.Sum(p => p.Prevista);
                real14 += Suma(s, n - 14, n);
            }

            return new AnalisisDemanda(
                DateTime.UtcNow, c.Corte, c.DiasDesdeCorte, semanas, patron, categorias, crecimiento, descenso, abc, topIrregulares,
                Math.Round(ultimos28, 1), Variacion(previos28, ultimos28),
                Math.Round(pron14, 1), Math.Round(real14, 1), Variacion(real14, pron14));
        }
    }
}
