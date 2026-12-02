
const RUTAS_PUBLICAS = new Set([
  '/',
  '/directorio',
  '/contacto',
  '/registro',
  '/acceso',
]);

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

module.exports = function registrarEstadisticas(app, { pool }) {

  // Registrar una visualización
  app.post('/api/estadisticas/visita', async (req, res) => {
    const { ruta, idEvento } = req.body || {};

    if (!req.is('application/json')) {
      return res.status(415).json({
        success: false,
        message: 'Formato no permitido.',
      });
    }

    const fetchSite = req.get('Sec-Fetch-Site');

    if (fetchSite && fetchSite !== 'same-origin') {
      return res.status(403).json({
        success: false,
        message: 'Origen no permitido.',
      });
    }

    if (
      !RUTAS_PUBLICAS.has(ruta) ||
      typeof idEvento !== 'string' ||
      !UUID_REGEX.test(idEvento)
    ) {
      return res.status(400).json({
        success: false,
        message: 'Visualización no válida.',
      });
    }

    try {
      await pool.query(
        `
        INSERT INTO public.estadisticas_visitas (
          id_evento,
          ruta
        )
        VALUES ($1, $2)
        ON CONFLICT (id_evento) DO NOTHING
        `,
        [idEvento, ruta]
      );

      return res.status(204).end();

    } catch (error) {
      console.error(
        'Error registrando visualización:',
        error.message
      );

      return res.status(500).json({
        success: false,
        message: 'No fue posible registrar la visualización.',
      });
    }
  });

  // Obtener estadísticas públicas
  app.get('/api/estadisticas', async (req, res) => {
    res.set('Cache-Control', 'no-store');

    try {
      const resultado = await pool.query(`
        WITH hoy AS (
          SELECT (
            NOW() AT TIME ZONE 'America/Mexico_City'
          )::DATE AS fecha
        ),

        resumen AS (
          SELECT
            COUNT(*) AS total,

            COUNT(*) FILTER (
              WHERE v.fecha = h.fecha
            ) AS hoy,

            COUNT(*) FILTER (
              WHERE v.fecha BETWEEN h.fecha - 6 AND h.fecha
            ) AS ultimos_7_dias,

            COUNT(*) FILTER (
              WHERE v.fecha BETWEEN h.fecha - 29 AND h.fecha
            ) AS ultimos_30_dias

          FROM public.estadisticas_visitas v
          CROSS JOIN hoy h
        ),

        calendario AS (
          SELECT h.fecha - g.n AS fecha
          FROM hoy h
          CROSS JOIN generate_series(0, 6) AS g(n)
        ),

        historial AS (
          SELECT
            c.fecha,
            COUNT(v.id_evento) AS vistas
          FROM calendario c
          LEFT JOIN public.estadisticas_visitas v
            ON v.fecha = c.fecha
          GROUP BY c.fecha
        ),

        paginas AS (
          SELECT
            ruta,
            COUNT(*) AS vistas
          FROM public.estadisticas_visitas
          GROUP BY ruta
        )

        SELECT json_build_object(
          'total', r.total,
          'hoy', r.hoy,
          'ultimos7Dias', r.ultimos_7_dias,
          'ultimos30Dias', r.ultimos_30_dias,

          'historial', (
            SELECT json_agg(
              json_build_object(
                'fecha', fecha,
                'vistas', vistas
              )
              ORDER BY fecha
            )
            FROM historial
          ),

          'paginas', (
            SELECT COALESCE(
              json_agg(
                json_build_object(
                  'ruta', ruta,
                  'vistas', vistas
                )
                ORDER BY vistas DESC, ruta
              ),
              '[]'::json
            )
            FROM paginas
          )
        ) AS datos

        FROM resumen r
      `);

      return res.status(200).json({
        success: true,
        data: resultado.rows[0].datos,
      });

    } catch (error) {
      console.error(
        'Error consultando estadísticas:',
        error.message
      );

      return res.status(500).json({
        success: false,
        message: 'No fue posible consultar las estadísticas.',
      });
    }
  });
};
