BEGIN;

CREATE TABLE IF NOT EXISTS public.estadisticas_visitas (
    id_evento UUID PRIMARY KEY,

    ruta VARCHAR(50) NOT NULL CHECK (
        ruta IN (
            '/',
            '/directorio',
            '/contacto',
            '/registro',
            '/acceso'
        )
    ),

    fecha DATE NOT NULL DEFAULT (
        (NOW() AT TIME ZONE 'America/Mexico_City')::DATE
    )
);

CREATE INDEX IF NOT EXISTS idx_estadisticas_visitas_fecha
ON public.estadisticas_visitas (fecha);

CREATE INDEX IF NOT EXISTS idx_estadisticas_visitas_ruta
ON public.estadisticas_visitas (ruta);

ALTER TABLE public.estadisticas_visitas
ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.estadisticas_visitas
FROM PUBLIC, anon, authenticated;

COMMIT;