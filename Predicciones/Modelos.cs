namespace ControlStock.Predicciones
{
    // ---------- Predicciones por producto ----------

    /// <summary>nivel: critico (cobertura ≤ 7 días) | atencion (no alcanza el horizonte) | normal | sobrestock (> 90 días).</summary>
    public record ProductoPronostico(
        int ProductoId,
        string Producto,
        string Sku,
        string Categoria,
        decimal Stock,
        double DemandaPrevista,
        double PromedioDiario,
        double? CoberturaDias,
        DateOnly? FechaQuiebre,
        string Nivel,
        decimal Sugerido,
        double TendenciaSemanalPct,
        double? PrecisionPct);

    public record KpisPredicciones(
        int ProductosAnalizados,
        int EnRiesgo,
        int Criticos,
        int Sobrestock,
        double DemandaTotalPrevista,
        double DemandaTotalPeriodoAnterior,
        double? PrecisionPromedioPct);

    public record ResumenPredicciones(
        DateTime GeneradoEn,
        DateOnly FechaCorte,
        int DiasDesdeCorte,
        int Horizonte,
        KpisPredicciones Kpis,
        IReadOnlyList<ProductoPronostico> Productos,
        int ProductosSinDatosSuficientes);

    public record PuntoHistorial(DateOnly Fecha, double Unidades);

    public record DetallePronostico(
        ProductoPronostico Resumen,
        IReadOnlyList<PuntoHistorial> Historial,
        IReadOnlyList<PuntoPronostico> Pronostico,
        IReadOnlyList<DiaPatron> PatronSemanal);

    // ---------- Análisis de demanda ----------

    public record SemanaDemanda(DateOnly Desde, double Unidades);

    public record DiaPatron(string Dia, double Indice, double PromedioUnidades, double ParticipacionPct);

    public record VariacionItem(string Nombre, string? Sku, double Anterior, double Actual, double? VariacionPct);

    public record ItemAbc(string Producto, string Sku, double Unidades, double PorcentajeAcumulado, string Clase);

    public record ResumenAbc(int ClaseA, int ClaseB, int ClaseC, double PorcentajeUnidadesA, IReadOnlyList<ItemAbc> Principales);

    public record ItemIrregular(string Producto, string Sku, double CoeficienteVariacion, double PromedioSemanal);

    public record AnalisisDemanda(
        DateTime GeneradoEn,
        DateOnly FechaCorte,
        int DiasDesdeCorte,
        IReadOnlyList<SemanaDemanda> Semanas,
        IReadOnlyList<DiaPatron> PatronSemanal,
        IReadOnlyList<VariacionItem> Categorias,
        IReadOnlyList<VariacionItem> Crecimiento,
        IReadOnlyList<VariacionItem> Descenso,
        ResumenAbc Abc,
        IReadOnlyList<ItemIrregular> Irregulares,
        double UnidadesUltimos28Dias,
        double? VariacionUnidades28DiasPct,
        double PronosticoProximos14Dias,
        double UnidadesUltimos14Dias,
        double? CambioPronosticoPct);

    // ---------- Redacción de la IA ----------

    public class AnalisisIADto
    {
        public DateTime GeneradoEn { get; set; }
        /// <summary>Modelo de Replicate usado, o "simulado" si no hay token configurado.</summary>
        public string Modelo { get; set; } = string.Empty;
        public bool Simulado { get; set; }
        public ControlStock.Reportes.InformeIA Informe { get; set; } = default!;
    }
}
