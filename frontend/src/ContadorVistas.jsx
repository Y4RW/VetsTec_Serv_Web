
import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

const paginasPublicas = new Set([
  '/',
  '/directorio',
  '/contacto',
  '/registro',
  '/acceso'
]);

export default function ContadorVistas() {
  const { pathname } = useLocation();
  const ultimaPagina = useRef(null);

  useEffect(() => {
    // Evitar registrar visitas en desarrollo.
    if (!import.meta.env.PROD) {
      return;
    }

    const pagina = pathname.replace(/\/+$/, '') || '/';

    // Evitar duplicados por renderizados.
    if (ultimaPagina.current === pagina) {
      return;
    }

    ultimaPagina.current = pagina;

    // Registrar únicamente páginas públicas.
    if (!paginasPublicas.has(pagina)) {
      return;
    }

    if (!window.crypto?.randomUUID) {
      return;
    }

    fetch('/api/estadisticas/visita', {
      method: 'POST',

      headers: {
        'Content-Type': 'application/json',
      },

      credentials: 'omit',

      body: JSON.stringify({
        ruta: pagina,
        idEvento: window.crypto.randomUUID()
      }),

      keepalive: true

    })
      .then((respuesta) => {
        if (!respuesta.ok) {
          console.warn(
            'No se pudo registrar la vista:',
            respuesta.status
          );
        }
      })
      .catch(() => {
        console.warn(
          'No se pudo registrar la vista'
        );
      });

  }, [pathname]);

  return null;
}
