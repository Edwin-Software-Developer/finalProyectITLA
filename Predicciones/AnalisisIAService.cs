using System.Text.Json;
using ControlStock.Reportes;

namespace ControlStock.Predicciones
{
    /// <summary>
    /// Pide a la IA (Replicate) que interprete los pronósticos y el análisis de demanda ya calculados por
    /// <see cref="PrediccionesService"/>. Reutiliza el cliente, el prompt base y la validación del informe de inventario.
    /// </summary>
    public class AnalisisIAService
    {
        private static readonly string[] TiposPredicciones = { "quiebre", "sobrestock", "tendencia", "general" };
        private static readonly string[] TiposDemanda = { "tendencia", "estacionalidad", "rotacion", "general" };
        private static readonly JsonSerializerOptions JsonDatos = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

        private const string TareaPredicciones = """
            TAREA: Interpreta el pronóstico de demanda de los próximos días. Los valores "demandaPrevista" son ESTIMACIONES estadísticas (estacionalidad semanal + tendencia), no certezas: preséntalos como tales. Indica qué productos se agotarían primero y cuándo ("fechaQuiebre"), cuánto conviene pedir ("sugerido"), qué productos tienen más stock del que se venderá (sobrestock) y qué tendencias importan. Si la "precisionPct" de un producto es baja (menos de 60) o falta, adviértelo como cautela en lugar de afirmar.

            ESQUEMA:
            {
              "titulo": string (máx. 90 caracteres),
              "resumen_ejecutivo": string (3 a 5 oraciones, máx. 700 caracteres),
              "hallazgos": [ { "tipo": "quiebre" | "sobrestock" | "tendencia" | "general", "producto": string | null, "detalle": string (máx. 220 caracteres) } ],
              "recomendaciones": [ { "prioridad": "alta" | "media" | "baja", "accion": string (máx. 200 caracteres, empieza con un verbo) } ]
            }
            Entre 3 y 8 hallazgos y entre 3 y 6 recomendaciones. Usa "quiebre" solo para productos con nivel "critico" o "atencion" y "sobrestock" solo para nivel "sobrestock".
            """;

        private const string TareaDemanda = """
            TAREA: Explica el comportamiento de la demanda con los datos de ventas: evolución semanal, patrón por día de la semana ("indice" 1.0 = día promedio), categorías y productos que suben o bajan (variación de los últimos 28 días frente a los 28 anteriores), concentración de ventas (clasificación ABC: A = productos que suman el 80 % de las unidades); cada día del patrón trae su "participacionPct" del volumen semanal: cítalo, no lo calcules. Nunca sumes ni compares cifras por tu cuenta, productos de demanda irregular (coeficiente de variación alto) y la proyección de los próximos 14 días. Explica qué significa cada hallazgo para las compras, el personal o las promociones.

            ESQUEMA:
            {
              "titulo": string (máx. 90 caracteres),
              "resumen_ejecutivo": string (3 a 5 oraciones, máx. 700 caracteres),
              "hallazgos": [ { "tipo": "tendencia" | "estacionalidad" | "rotacion" | "general", "producto": string | null, "detalle": string (máx. 220 caracteres) } ],
              "recomendaciones": [ { "prioridad": "alta" | "media" | "baja", "accion": string (máx. 200 caracteres, empieza con un verbo) } ]
            }
            Entre 3 y 8 hallazgos y entre 3 y 6 recomendaciones. En "producto" pon el nombre de un producto o categoría que aparezca literalmente en <datos>, o null si el hallazgo es general.
            """;

        private static readonly string SystemPredicciones = InformeIAService.PromptBase + "\n\n" + TareaPredicciones;
        private static readonly string SystemDemanda = InformeIAService.PromptBase + "\n\n" + TareaDemanda;

        private readonly ReplicateClient _replicate;
        private readonly ILogger<AnalisisIAService> _logger;

        public AnalisisIAService(ReplicateClient replicate, ILogger<AnalisisIAService> logger)
        {
            _replicate = replicate;
            _logger = logger;
        }

        // ------------------------------------------------------------------ predicciones

        public async Task<AnalisisIADto> PronosticoAsync(ResumenPredicciones datos, CancellationToken ct)
        {
            // La IA solo recibe lo relevante: KPIs y hasta 15 productos que requieren atención.
            var relevantes = datos.Productos.Where(p => p.Nivel != "normal").Take(15).ToList();
            if (!_replicate.Configurado)
            {
                _logger.LogWarning("Replicate:Token vacío; se devuelve un análisis simulado.");
                return Armar(SimularPredicciones(datos, relevantes), "simulado", true);
            }

            var carga = new
            {
                horizonteDias = datos.Horizonte,
                datosHasta = datos.FechaCorte,
                datos.Kpis,
                productos = relevantes,
                productosSinDatosSuficientes = datos.ProductosSinDatosSuficientes,
            };
            var conocidos = relevantes.ToDictionary(p => Normalizar(p.Producto), p => p.Nivel);

            return await GenerarAsync(SystemPredicciones, "pronóstico de demanda", $"los próximos {datos.Horizonte} días", carga,
                TiposPredicciones, informe => Depurar(informe, conocidos, esPredicciones: true), ct);
        }

        // ------------------------------------------------------------------ demanda

        public async Task<AnalisisIADto> DemandaAsync(AnalisisDemanda datos, CancellationToken ct)
        {
            if (!_replicate.Configurado)
            {
                _logger.LogWarning("Replicate:Token vacío; se devuelve un análisis simulado.");
                return Armar(SimularDemanda(datos), "simulado", true);
            }

            var carga = new
            {
                datosHasta = datos.FechaCorte,
                semanas = datos.Semanas.TakeLast(12),
                patronSemanal = datos.PatronSemanal,
                categorias = datos.Categorias,
                productosEnCrecimiento = datos.Crecimiento,
                productosEnDescenso = datos.Descenso,
                clasificacionAbc = new { datos.Abc.ClaseA, datos.Abc.ClaseB, datos.Abc.ClaseC, datos.Abc.PorcentajeUnidadesA },
                productosDemandaIrregular = datos.Irregulares,
                unidadesUltimos28Dias = datos.UnidadesUltimos28Dias,
                variacionUnidades28DiasPct = datos.VariacionUnidades28DiasPct,
                pronosticoProximos14Dias = datos.PronosticoProximos14Dias,
                unidadesUltimos14Dias = datos.UnidadesUltimos14Dias,
                cambioPronosticoPct = datos.CambioPronosticoPct,
            };
            var conocidos = datos.Categorias.Select(c => c.Nombre)
                .Concat(datos.Crecimiento.Select(p => p.Nombre))
                .Concat(datos.Descenso.Select(p => p.Nombre))
                .Concat(datos.Irregulares.Select(p => p.Producto))
                .ToDictionary(Normalizar, _ => "", StringComparer.Ordinal);

            return await GenerarAsync(SystemDemanda, "análisis de demanda", "ventas de las últimas 26 semanas", carga,
                TiposDemanda, informe => Depurar(informe, conocidos, esPredicciones: false), ct);
        }

        // ------------------------------------------------------------------ comunes

        private async Task<AnalisisIADto> GenerarAsync(
            string system, string tipoInforme, string periodo, object carga, string[] tipos, Action<InformeIA> depurar, CancellationToken ct)
        {
            var prompt =
                $"Tipo de informe: {tipoInforme}\nFecha de generación: {DateTime.UtcNow:yyyy-MM-dd}\nPeríodo: {periodo}\n\n" +
                "<datos>\n" + JsonSerializer.Serialize(carga, JsonDatos) + "\n</datos>\n\n" +
                "Genera el informe en el formato JSON indicado.";

            string? ultimoError = null;
            for (var intento = 1; intento <= 2; intento++)
            {
                var texto = await _replicate.GenerarAsync(
                    system,
                    ultimoError is null ? prompt : prompt + $"\n\nTu respuesta anterior no fue válida ({ultimoError}). Responde únicamente con el JSON.",
                    ct);

                if (InformeIAService.TryParsear(texto, out var informe, out ultimoError, tipos))
                {
                    depurar(informe!);
                    return Armar(informe!, _replicate.Modelo, false);
                }
                _logger.LogWarning("JSON de la IA inválido (intento {Intento}): {Error}", intento, ultimoError);
            }
            throw new ReplicateException("La IA devolvió un análisis con formato inválido. Intenta de nuevo.");
        }

        /// <summary>
        /// Defensa contra invenciones: se descartan hallazgos sobre productos que no se enviaron y, en
        /// predicciones, "quiebre"/"sobrestock" solo se conservan si el nivel calculado lo respalda.
        /// </summary>
        private static void Depurar(InformeIA informe, Dictionary<string, string> conocidos, bool esPredicciones)
        {
            informe.Hallazgos.RemoveAll(h =>
                !string.IsNullOrWhiteSpace(h.Producto) && !conocidos.ContainsKey(Normalizar(h.Producto)));

            if (esPredicciones)
            {
                foreach (var h in informe.Hallazgos)
                {
                    if (string.IsNullOrWhiteSpace(h.Producto)) continue;
                    var nivel = conocidos[Normalizar(h.Producto)];
                    if (h.Tipo == "quiebre" && nivel is not ("critico" or "atencion")) h.Tipo = "general";
                    else if (h.Tipo == "sobrestock" && nivel != "sobrestock") h.Tipo = "general";
                }
            }

            if (informe.Hallazgos.Count == 0)
                informe.Hallazgos.Add(new Hallazgo { Tipo = "general", Detalle = "No hay hallazgos específicos verificables con los datos disponibles." });
        }

        private static string Normalizar(string s) => s.Trim().ToLowerInvariant();

        private static AnalisisIADto Armar(InformeIA informe, string modelo, bool simulado) => new()
        {
            GeneradoEn = DateTime.UtcNow,
            Modelo = modelo,
            Simulado = simulado,
            Informe = informe,
        };

        // ------------------------------------------------------------------ modo simulado (sin token)

        private static InformeIA SimularPredicciones(ResumenPredicciones d, List<ProductoPronostico> relevantes)
        {
            var k = d.Kpis;
            var informe = new InformeIA
            {
                Titulo = $"Pronóstico de demanda a {d.Horizonte} días (simulado)",
                ResumenEjecutivo =
                    $"Se analizaron {k.ProductosAnalizados} productos con historial suficiente. Se estima una demanda de {k.DemandaTotalPrevista:N0} unidades " +
                    $"en los próximos {d.Horizonte} días, frente a {k.DemandaTotalPeriodoAnterior:N0} del período anterior. " +
                    $"{k.EnRiesgo} productos podrían quedarse sin stock ({k.Criticos} críticos) y {k.Sobrestock} tienen más existencias de las que se venderán. " +
                    "Este texto es simulado: configure Replicate:Token para que lo redacte la IA.",
            };

            foreach (var p in relevantes.Where(p => p.Nivel is "critico" or "atencion").Take(4))
                informe.Hallazgos.Add(new Hallazgo
                {
                    Tipo = "quiebre", Producto = p.Producto,
                    Detalle = $"Stock {p.Stock:N0} frente a una demanda prevista de {p.DemandaPrevista:N0} unidades" +
                              (p.FechaQuiebre is { } f ? $"; se agotaría hacia el {f:dd/MM/yyyy}." : "."),
                });
            foreach (var p in relevantes.Where(p => p.Nivel == "sobrestock").Take(3))
                informe.Hallazgos.Add(new Hallazgo
                {
                    Tipo = "sobrestock", Producto = p.Producto,
                    Detalle = p.CoberturaDias is { } c ? $"Stock para unos {c:N0} días de venta al ritmo previsto." : "Hay stock y no se espera demanda.",
                });
            if (informe.Hallazgos.Count == 0)
                informe.Hallazgos.Add(new Hallazgo { Tipo = "general", Detalle = "No se prevén quiebres ni sobrestock en el horizonte analizado." });

            foreach (var p in relevantes.Where(p => p.Sugerido > 0).Take(3))
                informe.Recomendaciones.Add(new Recomendacion { Prioridad = p.Nivel == "critico" ? "alta" : "media", Accion = $"Pedir unas {p.Sugerido:N0} unidades de {p.Producto}." });
            if (k.Sobrestock > 0)
                informe.Recomendaciones.Add(new Recomendacion { Prioridad = "media", Accion = "Evitar nuevas compras de los productos en sobrestock." });
            informe.Recomendaciones.Add(new Recomendacion { Prioridad = "baja", Accion = "Volver a generar el pronóstico cada semana para incorporar las ventas más recientes." });
            return informe;
        }

        private static InformeIA SimularDemanda(AnalisisDemanda d)
        {
            var informe = new InformeIA
            {
                Titulo = "Análisis de demanda (simulado)",
                ResumenEjecutivo =
                    $"En los últimos 28 días se vendieron {d.UnidadesUltimos28Dias:N0} unidades" +
                    (d.VariacionUnidades28DiasPct is { } v ? $" ({v:+0.#;-0.#}% frente a los 28 días anteriores)" : "") + ". " +
                    $"Se proyectan {d.PronosticoProximos14Dias:N0} unidades para los próximos 14 días. " +
                    $"{d.Abc.ClaseA} productos concentran el {d.Abc.PorcentajeUnidadesA:N0} % de las unidades vendidas. " +
                    "Este texto es simulado: configure Replicate:Token para que lo redacte la IA.",
            };

            var mejorDia = d.PatronSemanal.OrderByDescending(x => x.Indice).FirstOrDefault();
            var peorDia = d.PatronSemanal.OrderBy(x => x.Indice).FirstOrDefault();
            if (mejorDia is not null && peorDia is not null)
                informe.Hallazgos.Add(new Hallazgo { Tipo = "estacionalidad", Detalle = $"El día más fuerte es {mejorDia.Dia} (índice {mejorDia.Indice:0.00}) y el más flojo {peorDia.Dia} (índice {peorDia.Indice:0.00})." });
            foreach (var p in d.Crecimiento.Take(2))
                informe.Hallazgos.Add(new Hallazgo { Tipo = "tendencia", Producto = p.Nombre, Detalle = $"Sube {p.VariacionPct:0.#}% frente a los 28 días anteriores." });
            foreach (var p in d.Descenso.Take(2))
                informe.Hallazgos.Add(new Hallazgo { Tipo = "tendencia", Producto = p.Nombre, Detalle = $"Baja {Math.Abs(p.VariacionPct ?? 0):0.#}% frente a los 28 días anteriores." });
            foreach (var p in d.Irregulares.Take(1))
                informe.Hallazgos.Add(new Hallazgo { Tipo = "rotacion", Producto = p.Producto, Detalle = $"Demanda irregular (coeficiente de variación {p.CoeficienteVariacion:0.00})." });

            if (mejorDia is not null)
                informe.Recomendaciones.Add(new Recomendacion { Prioridad = "media", Accion = $"Reforzar el inventario y el personal para los días {mejorDia.Dia}." });
            if (d.Crecimiento.Count > 0)
                informe.Recomendaciones.Add(new Recomendacion { Prioridad = "alta", Accion = $"Asegurar existencias de {d.Crecimiento[0].Nombre}, que está en crecimiento." });
            informe.Recomendaciones.Add(new Recomendacion { Prioridad = "baja", Accion = "Priorizar el control de stock de los productos clase A." });
            return informe;
        }
    }
}
