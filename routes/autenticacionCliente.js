const SQL_ESQUEMA_CLIENTES = `
  CREATE TABLE IF NOT EXISTS public.usuarios_cliente (
    id SERIAL PRIMARY KEY,
    nombre VARCHAR(120) NOT NULL,
    correo VARCHAR(150) NOT NULL,
    telefono VARCHAR(20) NOT NULL,
    password_hash TEXT NOT NULL,
    activo BOOLEAN NOT NULL DEFAULT TRUE,
    fecha_registro TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ultimo_acceso TIMESTAMPTZ
  );

  CREATE UNIQUE INDEX IF NOT EXISTS ux_usuarios_cliente_correo
    ON public.usuarios_cliente (LOWER(correo));

  CREATE TABLE IF NOT EXISTS public.sesiones_cliente (
    id SERIAL PRIMARY KEY,
    token_hash VARCHAR(64) NOT NULL UNIQUE,
    id_usuario_cliente INTEGER NOT NULL
      REFERENCES public.usuarios_cliente(id) ON DELETE CASCADE,
    fecha_creacion TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ultimo_uso TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    fecha_expiracion TIMESTAMPTZ NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_sesiones_cliente_usuario
    ON public.sesiones_cliente (id_usuario_cliente);

  CREATE TABLE IF NOT EXISTS public.mascotas_cliente (
    id SERIAL PRIMARY KEY,
    id_usuario_cliente INTEGER NOT NULL
      REFERENCES public.usuarios_cliente(id) ON DELETE CASCADE,
    nombre VARCHAR(80) NOT NULL,
    especie VARCHAR(40) NOT NULL DEFAULT 'Perro',
    raza VARCHAR(80),
    edad_aprox VARCHAR(40),
    notas VARCHAR(250),
    fecha_registro TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS idx_mascotas_cliente_usuario
    ON public.mascotas_cliente (id_usuario_cliente);

  ALTER TABLE public.solicitudes_cita_publicas
    ADD COLUMN IF NOT EXISTS id_usuario_cliente INTEGER
      REFERENCES public.usuarios_cliente(id) ON DELETE SET NULL;

  ALTER TABLE public.solicitudes_cita_publicas
    ADD COLUMN IF NOT EXISTS id_mascota_cliente INTEGER
      REFERENCES public.mascotas_cliente(id) ON DELETE SET NULL;

  CREATE INDEX IF NOT EXISTS idx_solicitudes_cita_usuario_cliente
    ON public.solicitudes_cita_publicas (id_usuario_cliente);
`;

module.exports = function registrarAutenticacionCliente(
  app,
  { pool, bcrypt, crypto, allowedOrigins }
) {
  const COOKIE = 'vetstec_cliente';
  const SIETE_DIAS = 7 * 24 * 60 * 60 * 1000;
  const cookieOptions = {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/api',
  };

  const hash = (valor) => crypto.createHash('sha256').update(valor).digest('hex');
  const hashFicticio = bcrypt.hash(crypto.randomBytes(32).toString('hex'), 12);

  // Control de intentos en memoria para login/registro de clientes
  const intentosMemoria = new Map();
  function verificarIntentos(clave, maxIntentos = 15, ventanaMs = 15 * 60 * 1000) {
    const ahora = Date.now();
    if (intentosMemoria.size > 1000) {
      for (const [k, v] of intentosMemoria.entries()) {
        if (v.vence <= ahora) intentosMemoria.delete(k);
      }
    }
    const actual = intentosMemoria.get(clave);
    if (!actual || actual.vence <= ahora) {
      intentosMemoria.set(clave, { cuenta: 1, vence: ahora + ventanaMs });
      return 0;
    }
    actual.cuenta += 1;
    if (actual.cuenta > maxIntentos) {
      return Math.max(1, Math.ceil((actual.vence - ahora) / 1000));
    }
    return 0;
  }

  function fallo(status, message, code, retryAfter) {
    return Object.assign(new Error(message), { status, code, retryAfter });
  }

  function responderError(res, error) {
    if (!error.status) console.error('Error en cuenta de cliente:', error.message);
    if (error.retryAfter) res.set('Retry-After', String(error.retryAfter));
    return res.status(error.status || 503).json({
      success: false,
      message: error.status
        ? error.message
        : 'No fue posible completar la operación en este momento.',
      ...(error.status && error.code ? { code: error.code } : {}),
      ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}),
    });
  }

  function leerTokenCliente(req) {
    const valor = (req.headers.cookie || '')
      .split(';')
      .map((p) => p.trim())
      .find((p) => p.startsWith(`${COOKIE}=`))
      ?.slice(COOKIE.length + 1);
    return /^[a-f0-9]{64}$/.test(valor || '') ? valor : null;
  }

  function datosPublicosCliente(fila) {
    return {
      id: fila.id,
      nombre: fila.nombre,
      correo: fila.correo,
      telefono: fila.telefono,
      fechaRegistro: fila.fecha_registro,
    };
  }

  function protegerMutacion(req, res, next) {
    const origin = req.get('Origin');
    if (
      (origin && !allowedOrigins.includes(origin)) ||
      req.get('X-Requested-With') !== 'VetStec' ||
      !req.is('application/json')
    ) {
      return res.status(403).json({
        success: false,
        message: 'Solicitud no permitida. Vuelve a intentarlo desde VetStec.',
      });
    }
    next();
  }

  async function obtenerSesionClienteOpcional(req, db = pool) {
    const token = leerTokenCliente(req);
    if (!token) return null;
    try {
      const { rows } = await db.query(
        `
        UPDATE public.sesiones_cliente s
        SET ultimo_uso = CURRENT_TIMESTAMP
        FROM public.usuarios_cliente u
        WHERE s.token_hash = $1
          AND s.id_usuario_cliente = u.id
          AND s.fecha_expiracion > CURRENT_TIMESTAMP
          AND u.activo = TRUE
        RETURNING u.id, u.nombre, u.correo, u.telefono, u.fecha_registro
        `,
        [hash(token)]
      );
      return rows[0] ? datosPublicosCliente(rows[0]) : null;
    } catch {
      return null;
    }
  }

  async function requireCliente(req, res, next) {
    res.set('Cache-Control', 'no-store');
    const runner = async () => {
      try {
        const usuario = await obtenerSesionClienteOpcional(req);
        if (!usuario) {
          res.clearCookie(COOKIE, cookieOptions);
          return res.status(401).json({
            success: false,
            code: 'SIN_SESION_CLIENTE',
            message: 'Inicia sesión en tu cuenta de cliente para continuar.',
          });
        }
        req.cliente = usuario;
        next();
      } catch (error) {
        return responderError(res, error);
      }
    };

    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      return protegerMutacion(req, res, runner);
    }
    return runner();
  }

  app.use('/api/cliente', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  /* =========================================================
     REGISTRO DE CLIENTE / DUEÑO DE MASCOTA
     ========================================================= */
  app.post('/api/cliente/registro', protegerMutacion, async (req, res) => {
    let client;
    try {
      const esperaIp = verificarIntentos(`reg-ip:${req.ip}`, 20);
      if (esperaIp > 0) {
        throw fallo(429, 'Demasiados intentos recientes. Espera unos minutos.', 'LIMITE_INTENTOS', esperaIp);
      }

      const nombre = typeof req.body?.nombre === 'string' ? req.body.nombre.trim() : '';
      const correo = typeof req.body?.correo === 'string' ? req.body.correo.trim().toLowerCase() : '';
      const telefono = typeof req.body?.telefono === 'string' ? req.body.telefono.replace(/\D/g, '') : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const nombreMascota = typeof req.body?.nombreMascota === 'string' ? req.body.nombreMascota.trim() : '';
      const especieMascota = typeof req.body?.especieMascota === 'string' ? req.body.especieMascota.trim() : 'Perro';

      if (nombre.length < 2 || nombre.length > 120) {
        throw fallo(400, 'Escribe tu nombre completo (entre 2 y 120 caracteres).');
      }
      if (!correo || correo.length > 150 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) {
        throw fallo(400, 'Escribe un correo electrónico válido.');
      }
      if (telefono.length !== 10) {
        throw fallo(400, 'Tu teléfono o WhatsApp debe tener 10 dígitos.');
      }
      if ([...password].length < 8) {
        throw fallo(400, 'La contraseña debe tener al menos 8 caracteres.');
      }
      if (Buffer.byteLength(password, 'utf8') > 72) {
        throw fallo(400, 'La contraseña es demasiado larga.');
      }

      client = await pool.connect();
      await client.query('BEGIN');

      const existe = await client.query(
        'SELECT id FROM public.usuarios_cliente WHERE LOWER(correo) = $1 LIMIT 1',
        [correo]
      );
      if (existe.rowCount > 0) {
        throw fallo(409, 'Ya existe una cuenta de cliente registrada con ese correo.', 'CORREO_DUPLICADO');
      }

      const passwordHash = await bcrypt.hash(password, 12);
      const userInsert = await client.query(
        `
        INSERT INTO public.usuarios_cliente (nombre, correo, telefono, password_hash, ultimo_acceso)
        VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)
        RETURNING id, nombre, correo, telefono, fecha_registro
        `,
        [nombre, correo, telefono, passwordHash]
      );

      const nuevoUsuario = userInsert.rows[0];
      let mascotaInicial = null;

      if (nombreMascota && nombreMascota.length <= 80) {
        const especiesValidas = ['Perro', 'Gato', 'Otro'];
        const esp = especiesValidas.includes(especieMascota) ? especieMascota : 'Perro';
        const mascRes = await client.query(
          `
          INSERT INTO public.mascotas_cliente (id_usuario_cliente, nombre, especie)
          VALUES ($1, $2, $3)
          RETURNING id, nombre, especie, raza, edad_aprox, notas
          `,
          [nuevoUsuario.id, nombreMascota, esp]
        );
        mascotaInicial = mascRes.rows[0];
      }

      // Vincula solicitudes previas hechas sin cuenta con el mismo teléfono de 10 dígitos
      await client.query(
        `
        UPDATE public.solicitudes_cita_publicas
        SET id_usuario_cliente = $1
        WHERE id_usuario_cliente IS NULL AND telefono = $2
        `,
        [nuevoUsuario.id, telefono]
      );

      const token = crypto.randomBytes(32).toString('hex');
      await client.query(
        `
        INSERT INTO public.sesiones_cliente (token_hash, id_usuario_cliente, fecha_expiracion)
        VALUES ($1, $2, CURRENT_TIMESTAMP + INTERVAL '7 days')
        `,
        [hash(token), nuevoUsuario.id]
      );

      await client.query('COMMIT');

      res.cookie(COOKIE, token, { ...cookieOptions, maxAge: SIETE_DIAS });
      return res.status(201).json({
        success: true,
        message: 'Cuenta creada correctamente.',
        data: {
          usuario: datosPublicosCliente(nuevoUsuario),
          mascotaInicial,
        },
      });
    } catch (error) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      if (error.code === '23505') {
        return responderError(res, fallo(409, 'Ya existe una cuenta registrada con ese correo.', 'CORREO_DUPLICADO'));
      }
      return responderError(res, error);
    } finally {
      client?.release();
    }
  });

  /* =========================================================
     INICIO Y CIERRE DE SESIÓN DE CLIENTE
     ========================================================= */
  app.post('/api/cliente/login', protegerMutacion, async (req, res) => {
    let client;
    try {
      const correo = typeof req.body?.correo === 'string' ? req.body.correo.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!correo || correo.length > 150 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo) || !password || Buffer.byteLength(password, 'utf8') > 72) {
        throw fallo(400, 'Escribe tu correo y contraseña.');
      }

      const esperaIp = verificarIntentos(`login-ip:${req.ip}`, 30);
      const esperaCorreo = verificarIntentos(`login-mail:${correo}`, 10);
      const espera = Math.max(esperaIp, esperaCorreo);
      if (espera > 0) {
        throw fallo(429, 'Demasiados intentos de acceso. Espera unos minutos.', 'LIMITE_INTENTOS', espera);
      }

      client = await pool.connect();
      await client.query('BEGIN');

      const { rows } = await client.query(
        `
        SELECT id, nombre, correo, telefono, password_hash, activo, fecha_registro
        FROM public.usuarios_cliente
        WHERE LOWER(correo) = $1
        LIMIT 1
        FOR UPDATE
        `,
        [correo]
      );

      const usuario = rows[0];
      const coincide = await bcrypt.compare(password, usuario?.password_hash || await hashFicticio);
      if (!usuario || !coincide) {
        throw fallo(401, 'Correo o contraseña incorrectos.', 'CREDENCIALES_INVALIDAS');
      }
      if (!usuario.activo) {
        throw fallo(403, 'Tu cuenta está desactivada. Contacta a soporte.');
      }

      const anterior = leerTokenCliente(req);
      if (anterior) {
        await client.query('DELETE FROM public.sesiones_cliente WHERE token_hash = $1', [hash(anterior)]);
      }

      await client.query('DELETE FROM public.sesiones_cliente WHERE fecha_expiracion <= CURRENT_TIMESTAMP');

      const token = crypto.randomBytes(32).toString('hex');
      await client.query(
        `
        INSERT INTO public.sesiones_cliente (token_hash, id_usuario_cliente, fecha_expiracion)
        VALUES ($1, $2, CURRENT_TIMESTAMP + INTERVAL '7 days')
        `,
        [hash(token), usuario.id]
      );

      await client.query(
        'UPDATE public.usuarios_cliente SET ultimo_acceso = CURRENT_TIMESTAMP WHERE id = $1',
        [usuario.id]
      );

      // Vincula citas previas solicitadas con el mismo teléfono si no tenían usuario
      await client.query(
        `
        UPDATE public.solicitudes_cita_publicas
        SET id_usuario_cliente = $1
        WHERE id_usuario_cliente IS NULL AND telefono = $2
        `,
        [usuario.id, usuario.telefono]
      );

      await client.query('COMMIT');
      intentosMemoria.delete(`login-mail:${correo}`);

      res.cookie(COOKIE, token, { ...cookieOptions, maxAge: SIETE_DIAS });
      return res.json({
        success: true,
        data: { usuario: datosPublicosCliente(usuario) },
      });
    } catch (error) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      return responderError(res, error);
    } finally {
      client?.release();
    }
  });

  app.get('/api/cliente/sesion', requireCliente, async (req, res) => {
    return res.json({
      success: true,
      data: { usuario: req.cliente },
    });
  });

  app.post('/api/cliente/logout', protegerMutacion, async (req, res) => {
    try {
      const token = leerTokenCliente(req);
      if (token) {
        await pool.query('DELETE FROM public.sesiones_cliente WHERE token_hash = $1', [hash(token)]);
      }
      res.clearCookie(COOKIE, cookieOptions);
      return res.json({ success: true });
    } catch (error) {
      return responderError(res, error);
    }
  });

  /* =========================================================
     PERFIL Y MASCOTAS DEL CLIENTE
     ========================================================= */
  app.patch('/api/cliente/perfil', requireCliente, async (req, res) => {
    try {
      const nombre = typeof req.body?.nombre === 'string' ? req.body.nombre.trim() : '';
      const telefono = typeof req.body?.telefono === 'string' ? req.body.telefono.replace(/\D/g, '') : '';

      if (nombre.length < 2 || nombre.length > 120) {
        throw fallo(400, 'Escribe un nombre válido (2 a 120 caracteres).');
      }
      if (telefono.length !== 10) {
        throw fallo(400, 'El teléfono debe tener 10 dígitos.');
      }

      const { rows } = await pool.query(
        `
        UPDATE public.usuarios_cliente
        SET nombre = $1, telefono = $2
        WHERE id = $3
        RETURNING id, nombre, correo, telefono, fecha_registro
        `,
        [nombre, telefono, req.cliente.id]
      );

      return res.json({
        success: true,
        message: 'Perfil actualizado.',
        data: { usuario: datosPublicosCliente(rows[0]) },
      });
    } catch (error) {
      return responderError(res, error);
    }
  });

  app.get('/api/cliente/mascotas', requireCliente, async (req, res) => {
    try {
      const { rows } = await pool.query(
        `
        SELECT id, nombre, especie, raza, edad_aprox, notas, fecha_registro
        FROM public.mascotas_cliente
        WHERE id_usuario_cliente = $1
        ORDER BY id ASC
        `,
        [req.cliente.id]
      );
      return res.json({ success: true, data: rows });
    } catch (error) {
      return responderError(res, error);
    }
  });

  app.post('/api/cliente/mascotas', requireCliente, async (req, res) => {
    try {
      const nombre = typeof req.body?.nombre === 'string' ? req.body.nombre.trim() : '';
      const especieRaw = typeof req.body?.especie === 'string' ? req.body.especie.trim() : 'Perro';
      const raza = typeof req.body?.raza === 'string' ? req.body.raza.trim().slice(0, 80) : null;
      const edadAprox = typeof req.body?.edadAprox === 'string' ? req.body.edadAprox.trim().slice(0, 40) : null;
      const notas = typeof req.body?.notas === 'string' ? req.body.notas.trim().slice(0, 250) : null;

      if (!nombre || nombre.length > 80) {
        throw fallo(400, 'Escribe el nombre de tu mascota (máximo 80 caracteres).');
      }

      const especiesValidas = ['Perro', 'Gato', 'Otro'];
      const especie = especiesValidas.includes(especieRaw) ? especieRaw : 'Perro';

      const totalRes = await pool.query(
        'SELECT COUNT(*)::int AS total FROM public.mascotas_cliente WHERE id_usuario_cliente = $1',
        [req.cliente.id]
      );
      if (totalRes.rows[0].total >= 15) {
        throw fallo(400, 'Has alcanzado el límite de 15 mascotas registradas en tu perfil.');
      }

      const { rows } = await pool.query(
        `
        INSERT INTO public.mascotas_cliente (id_usuario_cliente, nombre, especie, raza, edad_aprox, notas)
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING id, nombre, especie, raza, edad_aprox, notas, fecha_registro
        `,
        [req.cliente.id, nombre, especie, raza || null, edadAprox || null, notas || null]
      );

      return res.status(201).json({
        success: true,
        message: 'Mascota agregada.',
        data: rows[0],
      });
    } catch (error) {
      return responderError(res, error);
    }
  });

  app.delete('/api/cliente/mascotas/:id', requireCliente, async (req, res) => {
    try {
      const idMascota = Number(req.params.id);
      if (!Number.isInteger(idMascota) || idMascota <= 0) {
        throw fallo(400, 'Mascota no válida.');
      }

      const { rowCount } = await pool.query(
        'DELETE FROM public.mascotas_cliente WHERE id = $1 AND id_usuario_cliente = $2',
        [idMascota, req.cliente.id]
      );
      if (!rowCount) {
        throw fallo(404, 'No se encontró la mascota.');
      }
      return res.json({ success: true });
    } catch (error) {
      return responderError(res, error);
    }
  });

  /* =========================================================
     HISTORIAL Y GESTIÓN DE CITAS DEL CLIENTE
     ========================================================= */
  app.get('/api/cliente/citas', requireCliente, async (req, res) => {
    try {
      const { rows } = await pool.query(
        `
        SELECT
          s.id,
          s.id_negocio,
          s.nombre_mascota,
          s.telefono,
          s.fecha_solicitada::text AS fecha_solicitada,
          to_char(s.hora_solicitada, 'HH24:MI') AS hora_solicitada,
          s.estado AS estado_solicitud,
          s.fecha_solicitud,
          n.nombre_establecimiento,
          n.tipo_servicio AS tipo_establecimiento,
          n.direccion,
          n.codigo_postal,
          n.telefono_whatsapp,
          c.id AS id_cita_confirmada,
          c.estado AS estado_cita,
          to_char(c.fecha_hora_programada, 'YYYY-MM-DD') AS fecha_programada,
          to_char(c.fecha_hora_programada, 'HH24:MI') AS hora_programada,
          sv.nombre_servicio,
          sv.precio_base,
          CASE
            WHEN e.id IS NOT NULL THEN BTRIM(COALESCE(e.nombre, '') || ' ' || COALESCE(e.apellido, ''))
            ELSE NULL
          END AS especialista
        FROM public.solicitudes_cita_publicas s
        JOIN public.configuracion_negocio n ON n.id = s.id_negocio
        LEFT JOIN public.citas c
          ON c.id_solicitud_publica = s.id AND c.id_negocio = s.id_negocio
        LEFT JOIN public.servicios sv
          ON sv.id = c.id_servicio AND sv.id_negocio = c.id_negocio
        LEFT JOIN public.empleados e
          ON e.id = c.id_empleado AND e.id_negocio = c.id_negocio
        WHERE s.id_usuario_cliente = $1
           OR (s.id_usuario_cliente IS NULL AND s.telefono = $2)
        ORDER BY
          COALESCE(c.fecha_hora_programada::date, s.fecha_solicitada) DESC,
          COALESCE(to_char(c.fecha_hora_programada, 'HH24:MI'), to_char(s.hora_solicitada, 'HH24:MI')) DESC,
          s.id DESC
        LIMIT 60
        `,
        [req.cliente.id, req.cliente.telefono]
      );

      return res.json({
        success: true,
        data: rows,
      });
    } catch (error) {
      return responderError(res, error);
    }
  });

  app.post('/api/cliente/citas/:id/cancelar', requireCliente, async (req, res) => {
    try {
      const idSolicitud = Number(req.params.id);
      if (!Number.isInteger(idSolicitud) || idSolicitud <= 0) {
        throw fallo(400, 'Solicitud inválida.');
      }

      const check = await pool.query(
        `
        SELECT s.id, s.estado, c.id AS id_cita, c.estado AS estado_cita
        FROM public.solicitudes_cita_publicas s
        LEFT JOIN public.citas c
          ON c.id_solicitud_publica = s.id AND c.id_negocio = s.id_negocio
        WHERE s.id = $1
          AND (s.id_usuario_cliente = $2 OR (s.id_usuario_cliente IS NULL AND s.telefono = $3))
        LIMIT 1
        `,
        [idSolicitud, req.cliente.id, req.cliente.telefono]
      );

      if (!check.rowCount) {
        throw fallo(404, 'No se encontró la solicitud de cita.');
      }

      const fila = check.rows[0];
      if (fila.id_cita && fila.estado_cita !== 'CANCELADA') {
        throw fallo(
          409,
          'Esta cita ya fue agendada por el establecimiento. Contáctalos directo por WhatsApp para reprogramar o cancelar.'
        );
      }

      if (['CANCELADA', 'RECHAZADA'].includes(fila.estado)) {
        throw fallo(409, 'Esta solicitud ya se encuentra cancelada.');
      }

      await pool.query(
        `
        UPDATE public.solicitudes_cita_publicas
        SET estado = 'CANCELADA', id_usuario_cliente = COALESCE(id_usuario_cliente, $2)
        WHERE id = $1
        `,
        [idSolicitud, req.cliente.id]
      );

      return res.json({
        success: true,
        message: 'Solicitud cancelada correctamente.',
      });
    } catch (error) {
      return responderError(res, error);
    }
  });

  return {
    requireCliente,
    obtenerSesionClienteOpcional,
    SQL_ESQUEMA_CLIENTES,
  };
};
