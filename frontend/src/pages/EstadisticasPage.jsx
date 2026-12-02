
import { useEffect, useState } from 'react';

const NOMBRES_PAGINAS = {
  '/': 'Inicio',
  '/directorio': 'Directorio',
  '/contacto': 'Contacto',
  '/registro': 'Registro',
  '/acceso': 'Iniciar sesión',
};

const formatoNumero = new Intl.NumberFormat('es-MX');

export default function EstadisticasPage() {
  const [datos, setDatos] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const [actualizacion, setActualizacion] = useState(null);
  const [consulta, setConsulta] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function obtenerEstadisticas() {
      setCargando(true);
      setError('');

      try {
        const respuesta = await fetch('/api/estadisticas', {
          signal: controller.signal,
          cache: 'no-store',
          credentials: 'omit',
        });

        if (!respuesta.ok) {
          throw new Error('Error al consultar estadísticas.');
        }

        const resultado = await respuesta.json();

        if (!resultado.success || !resultado.data) {
          throw new Error('No se encontraron estadísticas.');
        }

        setDatos(resultado.data);
        setActualizacion(new Date());

      } catch (err) {
        if (err.name !== 'AbortError') {
          setError('No fue posible cargar las estadísticas.');
        }
      } finally {
        if (!controller.signal.aborted) {
          setCargando(false);
        }
      }
    }

    obtenerEstadisticas();

    return () => controller.abort();

  }, [consulta]);

  const indicadores = datos ? [
    {
      titulo: 'Vistas totales',
      valor: datos.total,
      descripcion: 'Desde el inicio del registro',
    },
    {
      titulo: 'Vistas de hoy',
      valor: datos.hoy,
      descripcion: 'Actividad del día actual',
    },
    {
      titulo: 'Últimos 7 días',
      valor: datos.ultimos7Dias,
      descripcion: 'Actividad semanal',
    },
    {
      titulo: 'Últimos 30 días',
      valor: datos.ultimos30Dias,
      descripcion: 'Actividad mensual',
    },
  ] : [];

  const maximo = Math.max(
    1,
    ...(datos?.historial || []).map(
      (dia) => Number(dia.vistas)
    )
  );

  const paginas = Object.entries(NOMBRES_PAGINAS)
    .map(([ruta, nombre]) => ({
      ruta,
      nombre,
      vistas: Number(
        datos?.paginas?.find(
          (pagina) => pagina.ruta === ruta
        )?.vistas || 0
      ),
    }))
    .sort((a, b) => b.vistas - a.vistas);

  const paginaMaxima = Math.max(
    1,
    ...paginas.map((pagina) => pagina.vistas)
  );

  return (
    <div className="estadisticas-page">

      <section className="estadisticas-hero">
        <div className="container">
          <span className="eyebrow">
            Transparencia y alcance
          </span>

          <h1>Estadísticas de VetStec</h1>

          <p>
            Conoce el alcance, las visualizaciones
            y la actividad de nuestra plataforma.
          </p>
        </div>
      </section>

      <section className="container estadisticas-contenido">

        <div className="estadisticas-toolbar">
          <div>
            <h2>Resumen de actividad</h2>

            {actualizacion && (
              <p>
                Última consulta: {
                  actualizacion.toLocaleString('es-MX', {
                    timeZone: 'America/Mexico_City',
                  })
                }
              </p>
            )}
          </div>

          <button
            type="button"
            className="estadisticas-actualizar"
            disabled={cargando}
            onClick={() => setConsulta((valor) => valor + 1)}
          >
            {cargando
              ? 'Consultando...'
              : 'Actualizar datos'}
          </button>
        </div>

        {cargando && (
          <p role="status">
            Cargando estadísticas...
          </p>
        )}

        {error && (
          <p className="auth-error" role="alert">
            {error}
          </p>
        )}

        {datos && (
          <>
            <div className="estadisticas-grid">

              {indicadores.map((indicador) => (
                <article
                  className="estadisticas-card"
                  key={indicador.titulo}
                >
                  <h3>{indicador.titulo}</h3>

                  <strong>
                    {formatoNumero.format(indicador.valor)}
                  </strong>

                  <p>{indicador.descripcion}</p>
                </article>
              ))}

            </div>

            <div className="estadisticas-graficas">

              <article className="estadisticas-panel">
                <h2>Visualizaciones de los últimos 7 días</h2>

                <div className="estadisticas-barras">

                  {datos.historial.map((dia) => (
                    <div
                      className="estadisticas-columna"
                      key={dia.fecha}
                    >
                      <div className="estadisticas-barra-area">

                        <div
                          className="estadisticas-barra"
                          style={{
                            height: `${
                              Number(dia.vistas) / maximo * 100
                            }%`,
                          }}
                        >
                          <span>
                            {formatoNumero.format(dia.vistas)}
                          </span>
                        </div>

                      </div>

                      <small>
                        {dia.fecha.slice(8, 10)}/
                        {dia.fecha.slice(5, 7)}
                      </small>
                    </div>
                  ))}

                </div>
              </article>

              <article className="estadisticas-panel">
                <h2>Páginas más consultadas</h2>

                {paginas.map((pagina) => (
                  <div
                    className="estadisticas-pagina-item"
                    key={pagina.ruta}
                  >
                    <div className="estadisticas-pagina-label">

                      <span>{pagina.nombre}</span>

                      <strong>
                        {formatoNumero.format(pagina.vistas)}
                      </strong>

                    </div>

                    <div className="estadisticas-progreso">
                      <div
                        style={{
                          width: `${
                            pagina.vistas / paginaMaxima * 100
                          }%`,
                        }}
                      />
                    </div>
                  </div>
                ))}

              </article>

            </div>

            <div className="estadisticas-nota">
              <h3>Acerca de estos datos</h3>

              <p>
                Las estadísticas representan visualizaciones
                de páginas públicas y no visitantes únicos.
                No se almacenan datos personales en la
                tabla de estadísticas.
              </p>

              <p>
                Los periodos se calculan utilizando el horario
                de la Ciudad de México. Las consultas a este
                apartado no incrementan el contador.
              </p>
            </div>
          </>
        )}

      </section>
    </div>
  );
}
