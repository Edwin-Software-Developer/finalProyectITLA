using ControlStock.Predicciones;
using ControlStock.Reportes;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace ControlStock.Controllers
{
    /// <summary>Manejo común de errores de las rutas que cuestan una llamada a la IA.</summary>
    public abstract class IaControllerBase : ControllerBase
    {
        protected async Task<IActionResult> EjecutarAsync(Func<Task<IActionResult>> accion, ILogger logger)
        {
            try
            {
                return await accion();
            }
            catch (ReplicateException ex)
            {
                return StatusCode(StatusCodes.Status502BadGateway, ex.Message);
            }
            catch (TaskCanceledException) when (!HttpContext.RequestAborted.IsCancellationRequested)
            {
                return StatusCode(StatusCodes.Status504GatewayTimeout, "La IA tardó demasiado en responder. Intenta de nuevo.");
            }
            catch (HttpRequestException ex)
            {
                logger.LogError(ex, "No se pudo contactar a Replicate");
                return StatusCode(StatusCodes.Status502BadGateway, "No se pudo contactar al servicio de IA.");
            }
            catch (Microsoft.Data.SqlClient.SqlException ex)
            {
                logger.LogError(ex, "Error de base de datos");
                return StatusCode(StatusCodes.Status500InternalServerError, "Error al acceder a la base de datos.");
            }
        }
    }

    /// <summary>Pronóstico de demanda por producto (estadístico) y su interpretación con IA.</summary>
    [Route("api/[controller]")]
    [ApiController]
    [Authorize]
    public class PrediccionesController : IaControllerBase
    {
        private readonly PrediccionesService _service;
        private readonly AnalisisIAService _ia;
        private readonly ILogger<PrediccionesController> _logger;

        public PrediccionesController(PrediccionesService service, AnalisisIAService ia, ILogger<PrediccionesController> logger)
        {
            _service = service;
            _ia = ia;
            _logger = logger;
        }

        /// <summary>Pronóstico de todos los productos con historial suficiente (sin IA).</summary>
        [HttpGet("resumen")]
        public Task<IActionResult> Resumen([FromQuery] int horizonte = 14, CancellationToken ct = default) =>
            EjecutarAsync(async () => Ok(await _service.ResumenAsync(horizonte, ct)), _logger);

        /// <summary>Historial reciente y pronóstico diario (con banda del 80 %) de un producto.</summary>
        [HttpGet("producto/{id:int}")]
        public Task<IActionResult> Producto(int id, [FromQuery] int horizonte = 14, CancellationToken ct = default) =>
            EjecutarAsync(async () =>
            {
                var detalle = await _service.DetalleAsync(id, horizonte, ct);
                return detalle is null
                    ? NotFound("Ese producto no tiene historial de ventas suficiente para pronosticar.")
                    : Ok(detalle);
            }, _logger);

        /// <summary>Recalcula el pronóstico en el servidor y pide a la IA que lo interprete.</summary>
        [HttpPost("analisis-ia")]
        [EnableRateLimiting("reportes")]
        public Task<IActionResult> AnalisisIA([FromQuery] int horizonte = 14, CancellationToken ct = default) =>
            EjecutarAsync(async () =>
            {
                var datos = await _service.ResumenAsync(horizonte, ct);
                if (datos.Kpis.ProductosAnalizados == 0)
                    return BadRequest("Aún no hay ventas suficientes para pronosticar (se necesitan al menos 28 días de historial).");
                return Ok(await _ia.PronosticoAsync(datos, ct));
            }, _logger);
    }

    /// <summary>Análisis histórico de la demanda (estacionalidad, tendencias, ABC) y su interpretación con IA.</summary>
    [Route("api/[controller]")]
    [ApiController]
    [Authorize]
    public class DemandaController : IaControllerBase
    {
        private readonly PrediccionesService _service;
        private readonly AnalisisIAService _ia;
        private readonly ILogger<DemandaController> _logger;

        public DemandaController(PrediccionesService service, AnalisisIAService ia, ILogger<DemandaController> logger)
        {
            _service = service;
            _ia = ia;
            _logger = logger;
        }

        [HttpGet("analisis")]
        public Task<IActionResult> Analisis(CancellationToken ct = default) =>
            EjecutarAsync(async () => Ok(await _service.AnalisisAsync(ct)), _logger);

        [HttpPost("analisis-ia")]
        [EnableRateLimiting("reportes")]
        public Task<IActionResult> AnalisisIA(CancellationToken ct = default) =>
            EjecutarAsync(async () =>
            {
                var datos = await _service.AnalisisAsync(ct);
                if (datos.Semanas.Count == 0 || datos.UnidadesUltimos28Dias <= 0)
                    return BadRequest("Aún no hay ventas recientes para analizar.");
                return Ok(await _ia.DemandaAsync(datos, ct));
            }, _logger);
    }
}
