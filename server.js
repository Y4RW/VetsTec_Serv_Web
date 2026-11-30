require('dotenv').config();

const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');
const axios = require('axios');
const multer = require('multer');
const { createClient } = require('@supabase/supabase-js');
const WebSocket = require('ws');
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const nodemailer = require("nodemailer");
const fs = require("fs");
const path = require("path");
const YAML = require("yaml");
const swaggerUi = require("swagger-ui-express");
const helmet = require('helmet');
const morgan = require('morgan');
const { cuentaVerificadaSQL } = require('./lib/cuentasEstablecimiento');

const {
  reservas: reservasCitas,
  minutos: minutosCitas,
  ocupaHora: ocupaHoraCita,
} = require('./lib/agendaCitas');

const registroUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024,
  },
  fileFilter: (req, file, cb) => {
    const permitidos = [
      "image/jpeg",
      "image/png",
      "image/webp",
    ];

    if (!permitidos.includes(file.mimetype)) {
      return cb(
        new Error("Solo se permiten imágenes JPG, PNG o WEBP")
      );
    }

    cb(null, true);
  },
});

const app = express();

// Documentación de la API con Swagger
const openapiDoc = YAML.parse(
  fs.readFileSync(
    path.join(__dirname, "openapi.yaml"),
    "utf8"
  )
);

app.use(
  "/api-docs",
  swaggerUi.serve,
  swaggerUi.setup(openapiDoc)
);

const supabase =
  process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY
    ? createClient(
        process.env.SUPABASE_URL,
        process.env.SUPABASE_SECRET_KEY,
        {
          realtime: {
            transport: WebSocket,
          },
        }
      )
    : null;

const PORT = process.env.PORT || 3000;

const smtpTransporter = nodemailer.createTransport({
  service: "gmail",
  connectionTimeout: 10000,
  greetingTimeout: 10000,
  socketTimeout: 20000,
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_APP_PASSWORD,
  },
});

function tieneGmailOAuth2() {
  return Boolean(
    process.env.GMAIL_CLIENT_ID &&
      process.env.GMAIL_CLIENT_SECRET &&
      process.env.GMAIL_REFRESH_TOKEN
  );
}

async function obtenerAccessTokenGmail() {
  const params = new URLSearchParams({
    client_id: process.env.GMAIL_CLIENT_ID.trim(),
    client_secret: process.env.GMAIL_CLIENT_SECRET.trim(),
    refresh_token: process.env.GMAIL_REFRESH_TOKEN.trim(),
    grant_type: 'refresh_token',
  });

  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });

  if (!resp.ok) {
    const body = await resp.text().catch(() => '');
    throw new Error(`Error OAuth2 Gmail (${resp.status}): ${body}`);
  }
  const data = await resp.json();
  return data.access_token;
}

function codificarHeaderMime(texto) {
  return `=?UTF-8?B?${Buffer.from(String(texto || ''), 'utf8').toString('base64')}?=`;
}

const emailTransporter = {
  async sendMail({ from, to, replyTo, subject, text, html }) {
    if (process.env.BREVO_API_KEY) {
      const senderEmail = process.env.EMAIL_USER || "no-reply@vetstec.com";
      const resp = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          accept: "application/json",
          "api-key": process.env.BREVO_API_KEY,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          sender: { name: "VetStec", email: senderEmail },
          to: [{ email: String(to).trim() }],
          ...(replyTo ? { replyTo: { email: String(replyTo).trim() } } : {}),
          subject,
          textContent: text,
          ...(html ? { htmlContent: html } : {}),
        }),
      });
      if (!resp.ok) {
        const errBody = await resp.text().catch(() => "");
        throw new Error(`Brevo API error (${resp.status}): ${errBody}`);
      }
      return resp.json();
    }

    if (tieneGmailOAuth2()) {
      const accessToken = await obtenerAccessTokenGmail();
      const boundary = `vetstec_${Date.now().toString(36)}`;
      const headers = [
        from ? `From: ${from}` : `From: VetStec <${obtenerCorreoContacto()}>`,
        `To: ${String(to).trim()}`,
        ...(replyTo ? [`Reply-To: ${String(replyTo).trim()}`] : []),
        `Subject: ${codificarHeaderMime(subject)}`,
        'MIME-Version: 1.0',
        `Content-Type: multipart/alternative; boundary="${boundary}"`,
      ];

      const partes = [
        `--${boundary}`,
        'Content-Type: text/plain; charset="UTF-8"',
        'Content-Transfer-Encoding: base64',
        '',
        Buffer.from(String(text || ''), 'utf8').toString('base64'),
      ];

      if (html) {
        partes.push(
          `--${boundary}`,
          'Content-Type: text/html; charset="UTF-8"',
          'Content-Transfer-Encoding: base64',
          '',
          Buffer.from(String(html), 'utf8').toString('base64')
        );
      }
      partes.push(`--${boundary}--`, '');

      const rawMime = [...headers, '', ...partes].join('\r\n');
      const rawBase64Url = Buffer.from(rawMime, 'utf8')
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/g, '');

      const sendResp = await fetch(
        'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ raw: rawBase64Url }),
        }
      );

      if (!sendResp.ok) {
        const errBody = await sendResp.text().catch(() => '');
        throw new Error(`Gmail API error (${sendResp.status}): ${errBody}`);
      }
      return sendResp.json();
    }

    return smtpTransporter.sendMail({
      from,
      to,
      ...(replyTo ? { replyTo } : {}),
      subject,
      text,
      html,
    });
  },
};

function obtenerCorreoContacto() {
  return (
    process.env.CONTACT_EMAIL ||
    process.env.EMAIL_USER ||
    'vetstec.serviciotecnico@gmail.com'
  ).trim();
}

function correoContactoConfigurado() {
  const destino = obtenerCorreoContacto();
  if (!destino) return false;
  return Boolean(
    process.env.BREVO_API_KEY ||
      tieneGmailOAuth2() ||
      (process.env.EMAIL_USER && process.env.EMAIL_APP_PASSWORD)
  );
}

function escaparHtml(valor) {
  return String(valor ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* =========================================================
   MIDDLEWARES
   ========================================================= */

app.use(helmet({
  contentSecurityPolicy: false, // Evita conflictos con Swagger UI y mapas de Leaflet
}));
app.use(morgan('combined'));

const allowedOrigins = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:8080',
  'http://127.0.0.1:8080',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  `http://localhost:${PORT}`,
  `http://127.0.0.1:${PORT}`,
  ...(process.env.FRONTEND_URL
    ? [new URL(process.env.FRONTEND_URL).origin]
    : []),
];

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      const err = new Error('Origen no permitido por CORS');
      err.status = 403;
      return callback(err);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept'],
  })
);

app.use(express.json({ limit: '1mb' }));

require('./routes/geocodificacion')(app, axios);

/* =========================================================
   CONSULTA DE CÓDIGOS POSTALES
   ========================================================= */

const cacheCodigosPostales = new Map();

app.get('/api/codigos-postales/:cp', async (req, res) => {
  const codigoPostal = req.params.cp;

  if (!/^\d{5}$/.test(codigoPostal)) {
    return res.status(400).json({
      success: false,
      message: 'El código postal debe contener exactamente 5 dígitos.',
    });
  }

  const guardado = cacheCodigosPostales.get(codigoPostal);

  if (guardado && guardado.vence > Date.now()) {
    return res.json(guardado.datos);
  }

  const apiKey =
    process.env.CODIGOS_POSTALES_API_KEY?.trim();

  if (!apiKey) {
    return res.status(503).json({
      success: false,
      message: 'La consulta de códigos postales no está configurada.',
    });
  }

  try {
    const { data } = await axios.get(
      `https://api.codigos.zip/api/zip/${codigoPostal}`,
      {
        params: {
          pais: 'MX',
        },

        headers: {
          'X-API-Key': apiKey,
          Accept: 'application/json',
        },

        timeout: 10000,
        maxRedirects: 0,
      }
    );

    if (
      data?.codigo !== codigoPostal ||
      data?.paisCodigo !== 'MX' ||
      !Array.isArray(data?.colonias)
    ) {
      throw new Error('RESPUESTA_POSTAL_INVALIDA');
    }

    if (data.colonias.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'No se encontraron colonias para ese código postal.',
      });
    }

    const camposValidos = data.colonias.every((item) =>
      ['colonia', 'municipio', 'estado'].every((campo) =>
        typeof item?.[campo] === 'string' &&
        item[campo].trim()
      )
    );

    if (!camposValidos) {
      throw new Error('RESPUESTA_POSTAL_INVALIDA');
    }

    const datos = {
      success: true,

      codigoPostal,

      colonias: data.colonias.map((item) => ({
        colonia: item.colonia.trim(),
        municipio: item.municipio.trim(),
        estado: item.estado.trim(),

        tipoAsentamiento:
          typeof item.tipoAsentamiento === 'string'
            ? item.tipoAsentamiento.trim()
            : '',
      })),
    };

    // Reutiliza consultas durante una hora.
    // Solo guarda datos en memoria; no escribe en la BD.
    if (cacheCodigosPostales.size >= 250) {
      cacheCodigosPostales.delete(
        cacheCodigosPostales.keys().next().value
      );
    }

    cacheCodigosPostales.set(codigoPostal, {
      datos,
      vence: Date.now() + 60 * 60 * 1000,
    });

    return res.json(datos);
  } catch (error) {
    const estado = error.response?.status;

    if (estado === 404) {
      return res.status(404).json({
        success: false,
        message: 'No se encontró ese código postal.',
      });
    }

    if (estado === 401 || estado === 403) {
      return res.status(503).json({
        success: false,
        message: 'El servicio de códigos postales no está disponible.',
      });
    }

    if (estado === 429) {
      return res.status(503).json({
        success: false,
        message: 'Se alcanzó el límite de consultas. Intenta más tarde.',
      });
    }

    if (
      error.code === 'ECONNABORTED' ||
      error.code === 'ETIMEDOUT'
    ) {
      return res.status(504).json({
        success: false,
        message: 'La consulta tardó demasiado. Intenta nuevamente.',
      });
    }

    return res.status(502).json({
      success: false,
      message: 'No fue posible obtener la información del código postal.',
    });
  }
});

/* =========================================================
   POSTGRESQL
   ========================================================= */

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,

  // Supabase requiere SSL
  ssl: {
    rejectUnauthorized: false,
  },
});

/* =========================================================
   HEALTH CHECK
   ========================================================= */

app.get('/api/health', async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT NOW() AS server_time'
    );

    res.status(200).json({
      success: true,
      message: 'VetStec API funcionando correctamente',
      database: 'connected',
      serverTime: result.rows[0].server_time,
    });
  } catch (error) {
    console.error(
      'Error verificando la base de datos:',
      error.message
    );

    res.status(500).json({
      success: false,
      message: 'La API funciona, pero no hay conexión con la BD',
      database: 'disconnected',
    });
  }
});

/* =========================================================
   API EXTERNA - RAZAS DE PERROS
   ========================================================= */

app.get('/api/razas-perros', async (req, res) => {
  try {
    const response = await axios.get(
      'https://dog.ceo/api/breeds/list/all',
      {
        timeout: 8000,
      }
    );

    res.json({
      success: true,
      origen: 'API Externa (Dog CEO)',
      data: response.data.message,
    });
  } catch (error) {
    console.error(
      'Error consultando Dog CEO:',
      error.message
    );

    res.status(502).json({
      success: false,
      message:
        'No fue posible consultar el catálogo de razas',
    });
  }
});

/* =========================================================
   DIRECTORIO PÚBLICO - ESTABLECIMIENTOS
   ========================================================= */

app.get('/api/establecimientos', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const query = `
      SELECT
        n.id,
        n.nombre_establecimiento,
        n.tipo_servicio,
        n.telefono_whatsapp,
        n.direccion,
        n.codigo_postal,
        n.correo_contacto,
        n.descripcion,
        n.logo_url,
        n.latitud,
        n.longitud,

        COALESCE(
          json_agg(
            DISTINCT jsonb_build_object(
              'dia_semana', h.dia_semana,
              'hora_apertura', h.hora_apertura,
              'hora_cierre', h.hora_cierre,
              'cerrado', h.cerrado
            )
          )
          FILTER (WHERE h.id IS NOT NULL),
          '[]'::json
        ) AS horarios,

        COALESCE(
          (
            SELECT json_agg(
              json_build_object(
                'id', s.id,
                'nombre', s.nombre_servicio,
                'tipo', s.tipo_servicio,
                'duracion_min', s.tiempo_estimado_minutos,
                'precio', s.precio_base
              )
              ORDER BY s.nombre_servicio ASC
            )
            FROM public.servicios s
            WHERE s.id_negocio = n.id
          ),
          '[]'::json
        ) AS servicios

      FROM configuracion_negocio n

      LEFT JOIN horarios_negocio h
        ON h.id_negocio = n.id

      WHERE n.activo_directorio = TRUE
      AND EXISTS (
        SELECT 1 FROM verificacion_negocio v
        WHERE v.id_negocio = n.id AND v.estado = 'APROBADO'
      )
      
      AND ${cuentaVerificadaSQL('n.id')}

      GROUP BY n.id

      ORDER BY n.nombre_establecimiento ASC;
    `;

    const { rows } = await pool.query(query);

    res.status(200).json({
      success: true,
      total: rows.length,
      data: rows,
    });
  } catch (error) {
    console.error(
      'Error consultando establecimientos:',
      error.message
    );

    res.status(500).json({
      success: false,
      message:
        'No fue posible consultar los establecimientos',
    });
  }
});

/* =========================================================
   DIRECTORIO - DISPONIBILIDAD DE UN ESTABLECIMIENTO
   ========================================================= */

function convertirHoraAMinutos(hora) {
  if (!hora) {
    return null;
  }

  const [horas, minutos] = hora
    .slice(0, 5)
    .split(':')
    .map(Number);

  return horas * 60 + minutos;
}

function minutosAHora(minutosTotales) {
  const horas = Math.floor(
    minutosTotales / 60
  );

  const minutos =
    minutosTotales % 60;

  return `${String(horas).padStart(
    2,
    '0'
  )}:${String(minutos).padStart(
    2,
    '0'
  )}`;
}

function generarHorarios(
  horaApertura,
  horaCierre,
  horariosOcupados = []
) {
  const inicio =
    convertirHoraAMinutos(
      horaApertura
    );

  const fin =
    convertirHoraAMinutos(
      horaCierre
    );

  if (
    inicio === null ||
    fin === null ||
    inicio >= fin
  ) {
    return [];
  }

  const ocupados = new Set(
    horariosOcupados.map(
      (hora) => hora.slice(0, 5)
    )
  );

  const horarios = [];

  /*
   * Por ahora utilizamos intervalos de
   * 60 minutos.
   *
   * Posteriormente podremos sustituir esto
   * por la duración real de los servicios.
   */
  for (
    let minuto = inicio;
    minuto < fin;
    minuto += 60
  ) {
    const hora =
      minutosAHora(minuto);

    if (!ocupados.has(hora)) {
      horarios.push(hora);
    }
  }

  return horarios;
}

app.get('/api/establecimientos/:id/disponibilidad', async (req, res) => {
  const negocioId = Number(req.params.id);

  if (
    !Number.isInteger(negocioId) ||
    negocioId <= 0 ||
    negocioId > 2147483647
  ) {
    return res.status(400).json({
      success: false,
      message: 'Establecimiento inválido.',
    });
  }

  try {
    const negocio = await pool.query(`
      SELECT id,nombre_establecimiento
      FROM configuracion_negocio
      WHERE id=$1
        AND activo_directorio=TRUE
        AND EXISTS (
          SELECT 1
          FROM verificacion_negocio v
          WHERE v.id_negocio=configuracion_negocio.id
            AND v.estado='APROBADO'
        )
        AND ${cuentaVerificadaSQL('configuracion_negocio.id')}
      LIMIT 1
    `, [negocioId]);

    if (!negocio.rows.length) {
      return res.status(404).json({
        success: false,
        message: 'Establecimiento no encontrado.',
      });
    }

    const dias = await pool.query(`
      SELECT
        d.fecha::text AS fecha,
        d.capacidad_maxima,
        d.activo,
        h.hora_apertura,
        h.hora_cierre,
        h.cerrado
      FROM disponibilidad_negocio d
      LEFT JOIN horarios_negocio h
        ON h.id_negocio=d.id_negocio
        AND h.dia_semana=EXTRACT(DOW FROM d.fecha)::int
      WHERE d.id_negocio=$1
        AND d.fecha BETWEEN CURRENT_DATE+1 AND CURRENT_DATE+7
      ORDER BY d.fecha
    `, [negocioId]);

    const data = [];

    for (const dia of dias.rows) {
      const ocupadas = await reservasCitas(
        pool,
        negocioId,
        dia.fecha
      );

      const restantes = Math.max(
        0,
        dia.capacidad_maxima - ocupadas.length
      );

      const slots = [];

      if (
        dia.activo &&
        !dia.cerrado &&
        dia.hora_apertura &&
        dia.hora_cierre &&
        restantes > 0
      ) {
        for (
          let m = minutosCitas(dia.hora_apertura);
          m < minutosCitas(dia.hora_cierre);
          m += 60
        ) {
          if (!ocupadas.some(r => ocupaHoraCita(r, m))) {
            slots.push(minutosAHora(m));
          }
        }
      }

      data.push({
        date: dia.fecha,
        status: !slots.length
          ? 'full'
          : restantes <= Math.max(
            1,
            Math.ceil(dia.capacidad_maxima * 0.4)
          )
            ? 'limited'
            : 'available',
        capacity: dia.capacidad_maxima,
        used: ocupadas.length,
        remaining: restantes,
        openTime: dia.hora_apertura,
        closeTime: dia.hora_cierre,
        slots,
      });
    }

    res.set('Cache-Control', 'no-store');

    return res.json({
      success: true,
      establishment: {
        id: negocio.rows[0].id,
        name: negocio.rows[0].nombre_establecimiento,
      },
      total: data.length,
      data,
    });
  } catch (e) {
    console.error('Disponibilidad:', e.code || 'ERROR');

    return res.status(503).json({
      success: false,
      message: 'No fue posible consultar la disponibilidad.',
    });
  }
});

/* =========================================================
   SOLICITUD PÚBLICA DE CITA
   ========================================================= */

app.post('/api/solicitudes-cita', async (req, res) => {
  const {
    idNegocio,
    nombreMascota,
    telefono,
    fecha,
    hora,
  } = req.body;

  const negocioId = Number(idNegocio);

  const mascota =
    typeof nombreMascota === 'string'
      ? nombreMascota.trim()
      : '';

  const telefonoLimpio =
    typeof telefono === 'string'
      ? telefono.replace(/\D/g, '')
      : '';

  /* =========================
     VALIDACIONES BÁSICAS
     ========================= */

  if (
    !Number.isInteger(negocioId) ||
    negocioId <= 0
  ) {
    return res.status(400).json({
      success: false,
      message:
        'El establecimiento seleccionado no es válido.',
    });
  }

  if (
    mascota.length < 1 ||
    mascota.length > 80
  ) {
    return res.status(400).json({
      success: false,
      message:
        'Escribe un nombre válido para la mascota.',
    });
  }

  if (telefonoLimpio.length !== 10) {
    return res.status(400).json({
      success: false,
      message:
        'El teléfono debe contener 10 dígitos.',
    });
  }

  if (
    typeof fecha !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(fecha)
  ) {
    return res.status(400).json({
      success: false,
      message:
        'La fecha seleccionada no es válida.',
    });
  }

  if (
    typeof hora !== 'string' ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)
  ) {
    return res.status(400).json({
      success: false,
      message:
        'El horario seleccionado no es válido.',
    });
  }

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    /* =========================
       VERIFICAR NEGOCIO
       ========================= */

    const negocioResult =
      await client.query(
        `
          SELECT
            id,
            nombre_establecimiento

          FROM configuracion_negocio

          WHERE id = $1
            AND activo_directorio = TRUE
            AND EXISTS (
              SELECT 1 FROM verificacion_negocio v
              WHERE v.id_negocio = configuracion_negocio.id AND v.estado = 'APROBADO'
            )
            AND ${cuentaVerificadaSQL('configuracion_negocio.id')}

          LIMIT 1
          FOR UPDATE
        `,
        [negocioId]
      );

    if (negocioResult.rows.length === 0) {
      await client.query('ROLLBACK');

      return res.status(404).json({
        success: false,
        message:
          'El establecimiento ya no se encuentra disponible.',
      });
    }

    /* =========================
       VERIFICAR FECHA
       ========================= */

    const fechaResult =
      await client.query(
        `
          SELECT
            ($1::date > CURRENT_DATE)
              AS es_futura
        `,
        [fecha]
      );

    if (!fechaResult.rows[0].es_futura) {
      await client.query('ROLLBACK');

      return res.status(400).json({
        success: false,
        message:
          'Solo puedes solicitar citas para fechas futuras.',
      });
    }

    /* ==================================================
       BLOQUEAMOS LA DISPONIBILIDAD DE ESE DÍA
       Esto ayuda a evitar concurrencia.
       ================================================== */

    const disponibilidadResult =
      await client.query(
        `
          SELECT
            id,
            capacidad_maxima,
            activo

          FROM disponibilidad_negocio

          WHERE id_negocio = $1
            AND fecha = $2

          FOR UPDATE
        `,
        [
          negocioId,
          fecha,
        ]
      );

    if (
      disponibilidadResult.rows.length === 0 ||
      !disponibilidadResult.rows[0].activo
    ) {
      await client.query('ROLLBACK');

      return res.status(409).json({
        success: false,
        message:
          'El establecimiento no publicó disponibilidad para ese día.',
      });
    }

    /* =========================
       VERIFICAR HORARIO
       ========================= */

    const horarioResult =
      await client.query(
        `
          SELECT
            hora_apertura,
            hora_cierre,
            cerrado

          FROM horarios_negocio

          WHERE id_negocio = $1

            AND dia_semana =
              EXTRACT(
                DOW FROM $2::date
              )::integer

          LIMIT 1
        `,
        [
          negocioId,
          fecha,
        ]
      );

    if (
      horarioResult.rows.length === 0 ||
      horarioResult.rows[0].cerrado
    ) {
      await client.query('ROLLBACK');

      return res.status(409).json({
        success: false,
        message:
          'El establecimiento permanece cerrado ese día.',
      });
    }

    const horario =
      horarioResult.rows[0];

    const dentroDelHorario =
          await client.query(
            `
              SELECT
                (
                  $1::time >= $2::time
                  AND
                  ($1::time + INTERVAL '60 minutes') <= $3::time
                ) AS valido
            `,
            [
              hora,
              horario.hora_apertura,
              horario.hora_cierre,
            ]
          );

    if (!dentroDelHorario.rows[0].valido) {
      await client.query('ROLLBACK');

      return res.status(409).json({
        success: false,
        message:
          'El horario seleccionado se encuentra fuera del horario de atención.',
      });
    }

    /* =========================
       CAPACIDAD DEL DÍA
       ========================= */

    const reservasDelDia = await reservasCitas(
      client,
      negocioId,
      fecha
    );

    const utilizadas = reservasDelDia.length;

    const capacidad =
      disponibilidadResult.rows[0].capacidad_maxima;

    if (utilizadas >= capacidad) {
      await client.query('ROLLBACK');

      return res.status(409).json({
        success: false,
        message:
          'Ese día ya alcanzó su capacidad máxima. Selecciona otra fecha.',
      });
    }

    /* =========================
       HORARIO YA OCUPADO
       ========================= */

    const horarioOcupado = reservasDelDia.some(
      r => ocupaHoraCita(r, minutosCitas(hora))
    );

    if (horarioOcupado) {
      await client.query('ROLLBACK');

      return res.status(409).json({
        success: false,
        message:
          'Ese horario acaba de ser solicitado. Selecciona otro horario.',
      });
    }

    /* =========================
       GUARDAR SOLICITUD
       ========================= */

    const sesionCliente =
      typeof obtenerSesionClienteActual === 'function'
        ? await obtenerSesionClienteActual(req, client)
        : null;

    let idMascotaCliente = Number(req.body?.idMascotaCliente);
    if (!Number.isInteger(idMascotaCliente) || idMascotaCliente <= 0 || !sesionCliente) {
      idMascotaCliente = null;
    } else {
      const mascotaPropia = await client.query(
        'SELECT id FROM public.mascotas_cliente WHERE id = $1 AND id_usuario_cliente = $2 LIMIT 1',
        [idMascotaCliente, sesionCliente.id]
      );
      if (!mascotaPropia.rowCount) {
        idMascotaCliente = null;
      }
    }

    if (sesionCliente && !idMascotaCliente && req.body?.guardarMascota === true) {
      const totalM = await client.query(
        'SELECT COUNT(*)::int AS total FROM public.mascotas_cliente WHERE id_usuario_cliente = $1',
        [sesionCliente.id]
      );
      if (totalM.rows[0].total < 15) {
        const nuevaMascota = await client.query(
          `
          INSERT INTO public.mascotas_cliente (id_usuario_cliente, nombre, especie)
          VALUES ($1, $2, 'Perro')
          RETURNING id
          `,
          [sesionCliente.id, mascota]
        );
        idMascotaCliente = nuevaMascota.rows[0]?.id || null;
      }
    }

    const insertResult =
      await client.query(
        `
          INSERT INTO solicitudes_cita_publicas (
            id_negocio,
            nombre_mascota,
            telefono,
            fecha_solicitada,
            hora_solicitada,
            estado,
            id_usuario_cliente,
            id_mascota_cliente
          )

          VALUES (
            $1,
            $2,
            $3,
            $4,
            $5,
            'PENDIENTE',
            $6,
            $7
          )

          RETURNING
            id,
            id_negocio,
            nombre_mascota,
            fecha_solicitada,
            hora_solicitada,
            estado,
            fecha_solicitud
        `,
        [
          negocioId,
          mascota,
          telefonoLimpio,
          fecha,
          hora,
          sesionCliente ? sesionCliente.id : null,
          idMascotaCliente,
        ]
      );

    await client.query('COMMIT');

    res.status(201).json({
      success: true,

      message:
        'Solicitud enviada correctamente.',

      data: insertResult.rows[0],
    });
  } catch (error) {
    await client.query('ROLLBACK');

    console.error(
      'Error registrando solicitud de cita:',
      error.message
    );

    res.status(500).json({
      success: false,
      message:
        'No fue posible registrar la solicitud de cita.',
    });
  } finally {
    client.release();
  }
});

/* =========================================================
   CONTACTO PÚBLICO
   ========================================================= */

app.get('/api/contacto/info', (req, res) => {
  const correo = obtenerCorreoContacto();
  res.json({
    success: true,
    data: {
      correo: correo || null,
      correoConfigurado: correoContactoConfigurado(),
    },
  });
});

app.post('/api/contacto', async (req, res) => {
  const {
    nombre,
    correo,
    asunto,
    descripcion,
  } = req.body;

  const nombreLimpio =
    typeof nombre === 'string'
      ? nombre.trim()
      : '';

  const correoLimpio =
    typeof correo === 'string'
      ? correo.trim().toLowerCase()
      : '';

  const asuntoLimpio =
    typeof asunto === 'string' && asunto.trim()
      ? asunto.trim().slice(0, 100)
      : 'Consulta general';

  const descripcionLimpia =
    typeof descripcion === 'string'
      ? descripcion.trim()
      : '';

  /* =========================
     VALIDACIONES
     ========================= */

  if (
    nombreLimpio.length < 2 ||
    nombreLimpio.length > 120
  ) {
    return res.status(400).json({
      success: false,
      message:
        'Escribe un nombre válido.',
    });
  }

  const emailRegex =
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  if (
    !emailRegex.test(correoLimpio) ||
    correoLimpio.length > 150
  ) {
    return res.status(400).json({
      success: false,
      message:
        'Escribe un correo electrónico válido.',
    });
  }

  if (
    descripcionLimpia.length < 10 ||
    descripcionLimpia.length > 2000
  ) {
    return res.status(400).json({
      success: false,
      message:
        'El mensaje debe contener entre 10 y 2000 caracteres.',
    });
  }

  const descripcionParaBd =
    typeof asunto === 'string' && asunto.trim()
      ? `[${asuntoLimpio}] ${descripcionLimpia}`.slice(0, 2000)
      : descripcionLimpia;

  try {
    const result = await pool.query(
      `
        INSERT INTO mensajes_contacto (
          nombre,
          correo,
          descripcion,
          estado
        )

        VALUES (
          $1,
          $2,
          $3,
          'NUEVO'
        )

        RETURNING
          id,
          nombre,
          correo,
          estado,
          fecha_envio
      `,
      [
        nombreLimpio,
        correoLimpio,
        descripcionParaBd,
      ]
    );

    const registro = result.rows[0];
    const correoDestino = obtenerCorreoContacto();
    let correoEnviado = false;
    let confirmacionEnviada = false;

    if (correoContactoConfigurado()) {
      const remitente = process.env.EMAIL_USER?.trim() || correoDestino;
      const fechaTexto = new Date(registro.fecha_envio || Date.now()).toLocaleString(
        'es-MX',
        { dateStyle: 'medium', timeStyle: 'short' }
      );
      const htmlMensaje = escaparHtml(descripcionLimpia).replace(/\r?\n/g, '<br />');

      try {
        await emailTransporter.sendMail({
          from: `"VetStec Contacto" <${remitente}>`,
          to: correoDestino,
          replyTo: correoLimpio,
          subject: `[VetStec Contacto #${registro.id}] ${asuntoLimpio} — ${nombreLimpio}`,
          text: [
            `Nuevo mensaje recibido desde la página de Contacto de VetStec`,
            `------------------------------------------------------------`,
            `Folio: #${registro.id}`,
            `Fecha: ${fechaTexto}`,
            `Asunto: ${asuntoLimpio}`,
            `Nombre: ${nombreLimpio}`,
            `Correo del remitente: ${correoLimpio}`,
            ``,
            `Mensaje:`,
            descripcionLimpia,
            ``,
            `Puedes responder directamente a este correo para contestar a ${nombreLimpio}.`,
          ].join('\n'),
          html: `
            <div style="font-family:Arial,Helvetica,sans-serif;max-width:620px;margin:0 auto;color:#132842;background:#f7fafc;padding:24px;border-radius:14px;">
              <div style="background:#14366b;color:#ffffff;padding:20px 24px;border-radius:12px 12px 0 0;">
                <p style="margin:0;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#8ff0ec;font-weight:700;">VetStec · Comunicación Web</p>
                <h2 style="margin:6px 0 0;font-size:20px;">Nuevo mensaje de contacto #${registro.id}</h2>
              </div>
              <div style="background:#ffffff;padding:24px;border:1px solid #dbe5f0;border-top:0;border-radius:0 0 12px 12px;">
                <table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:18px;">
                  <tr>
                    <td style="padding:6px 0;color:#4b5b70;width:130px;"><strong>Asunto:</strong></td>
                    <td style="padding:6px 0;color:#0d2449;">${escaparHtml(asuntoLimpio)}</td>
                  </tr>
                  <tr>
                    <td style="padding:6px 0;color:#4b5b70;"><strong>Nombre:</strong></td>
                    <td style="padding:6px 0;color:#0d2449;">${escaparHtml(nombreLimpio)}</td>
                  </tr>
                  <tr>
                    <td style="padding:6px 0;color:#4b5b70;"><strong>Correo:</strong></td>
                    <td style="padding:6px 0;"><a href="mailto:${escaparHtml(correoLimpio)}" style="color:#097371;font-weight:700;">${escaparHtml(correoLimpio)}</a></td>
                  </tr>
                  <tr>
                    <td style="padding:6px 0;color:#4b5b70;"><strong>Fecha:</strong></td>
                    <td style="padding:6px 0;color:#0d2449;">${escaparHtml(fechaTexto)}</td>
                  </tr>
                </table>
                <div style="padding:16px;background:#f4f8fc;border-left:4px solid #0e9f9d;border-radius:8px;line-height:1.6;font-size:15px;">
                  ${htmlMensaje}
                </div>
                <p style="margin:18px 0 0;font-size:12px;color:#4b5b70;">
                  Responde directamente a este correo para comunicarte con <strong>${escaparHtml(nombreLimpio)}</strong>.
                </p>
              </div>
            </div>
          `,
        });

        correoEnviado = true;

        if (correoLimpio !== correoDestino.toLowerCase()) {
          try {
            await emailTransporter.sendMail({
              from: `"VetStec" <${remitente}>`,
              to: correoLimpio,
              replyTo: correoDestino,
              subject: `Recibimos tu mensaje (#${registro.id}) — VetStec`,
              text: [
                `Hola ${nombreLimpio},`,
                ``,
                `Confirmamos que recibimos tu mensaje en VetStec (Folio #${registro.id}).`,
                `Asunto: ${asuntoLimpio}`,
                ``,
                `Tu mensaje:`,
                descripcionLimpia,
                ``,
                `Nuestro equipo revisará tu solicitud y te responderá a la brevedad desde ${correoDestino}.`,
                ``,
                `Equipo VetStec`,
              ].join('\n'),
              html: `
                <div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;color:#132842;background:#f7fafc;padding:24px;border-radius:14px;">
                  <div style="background:#14366b;color:#ffffff;padding:20px 24px;border-radius:12px 12px 0 0;">
                    <p style="margin:0;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#8ff0ec;font-weight:700;">VetStec</p>
                    <h2 style="margin:6px 0 0;font-size:20px;">Hemos recibido tu mensaje</h2>
                  </div>
                  <div style="background:#ffffff;padding:24px;border:1px solid #dbe5f0;border-top:0;border-radius:0 0 12px 12px;line-height:1.6;">
                    <p style="margin:0 0 12px;">Hola <strong>${escaparHtml(nombreLimpio)}</strong>,</p>
                    <p style="margin:0 0 16px;">Gracias por comunicarte con VetStec. Tu mensaje quedó registrado con el folio <strong>#${registro.id}</strong> bajo el motivo <strong>${escaparHtml(asuntoLimpio)}</strong>.</p>
                    <div style="padding:14px 16px;background:#f4f8fc;border-left:4px solid #0e9f9d;border-radius:8px;margin-bottom:16px;font-size:14px;">
                      ${htmlMensaje}
                    </div>
                    <p style="margin:0;font-size:13px;color:#4b5b70;">
                      Te responderemos a la brevedad desde <a href="mailto:${escaparHtml(correoDestino)}" style="color:#097371;font-weight:700;">${escaparHtml(correoDestino)}</a>.
                    </p>
                  </div>
                </div>
              `,
            });
            confirmacionEnviada = true;
          } catch (confirmError) {
            console.warn(
              'Aviso al enviar acuse de contacto al remitente:',
              confirmError.message
            );
          }
        }
      } catch (mailError) {
        console.error(
          '❌ Error enviando correo de contacto:',
          mailError.message
        );
      }
    } else {
      console.warn(
        '⚠️ Mensaje de contacto guardado en BD, pero falta configurar EMAIL_USER y EMAIL_APP_PASSWORD (o BREVO_API_KEY) para notificar por correo.'
      );
    }

    res.status(201).json({
      success: true,
      correoEnviado,
      confirmacionEnviada,
      correoDestino: correoDestino || null,
      message: correoEnviado
        ? 'Tu mensaje fue enviado correctamente al correo oficial de VetStec.'
        : 'Tu mensaje quedó guardado correctamente, pero no se pudo enviar la notificación por correo en este momento.',
      data: registro,
    });
  } catch (error) {
    console.error(
      'Error registrando mensaje de contacto:',
      error.message
    );

    res.status(500).json({
      success: false,
      message:
        'No fue posible enviar tu mensaje. Inténtalo nuevamente.',
    });
  }
});

async function subirArchivoASupabase(
  file,
  bucket,
  carpeta = 'general',
  esPublico = false
) {
  if (!file) {
    throw new Error('No se recibió ningún archivo');
  }

  const tiposPermitidos = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
  };

  const extension = tiposPermitidos[file.mimetype];

  if (!extension) {
    throw new Error(
      'Solo se permiten imágenes JPG, PNG o WEBP'
    );
  }

  if (file.size > 5 * 1024 * 1024) {
    throw new Error(
      'La imagen no puede superar los 5 MB'
    );
  }

  const nombreArchivo =
    `${carpeta}/${Date.now()}-${Math.random()
      .toString(36)
      .slice(2)}.${extension}`;

  const { error } = await supabase.storage
    .from(bucket)
    .upload(nombreArchivo, file.buffer, {
      contentType: file.mimetype,
      upsert: false,
    });

  if (error) {
    throw error;
  }

  if (esPublico) {
    const { data } = supabase.storage
      .from(bucket)
      .getPublicUrl(nombreArchivo);

    return {
      path: nombreArchivo,
      publicUrl: data.publicUrl,
    };
  }

  return {
    path: nombreArchivo,
  };
}

app.post(
  "/api/registro-negocio",
  registroUpload.fields([
    { name: "logo", maxCount: 1 },
    { name: "evidencia", maxCount: 1 },
  ]),
  async (req, res) => {
    const client = await pool.connect();

    let logoPath = null;
    let evidenciaPath = null;

    try {
      const {
        nombreEstablecimiento,
        tipoServicio,
        telefonoWhatsapp,
        correoContacto,
        direccion,
        codigoPostal,
        descripcion,
        latitud,
        longitud,
        correo,
        password,
        nombreResponsable,
        cedulaProfesional,
      } = req.body;

      // ==========================================
      // VALIDACIONES
      // ==========================================

      const tiposPermitidos = [
        "VETERINARIA",
        "ESTETICA",
        "AMBAS",
      ];

      if (
        !nombreEstablecimiento ||
        !tipoServicio ||
        !telefonoWhatsapp ||
        !correoContacto ||
        !direccion ||
        !codigoPostal ||
        !latitud ||
        !longitud ||
        !correo ||
        !password
      ) {
        return res.status(400).json({
          success: false,
          message:
            "Faltan datos obligatorios para realizar el registro.",
        });
      }

      if (!tiposPermitidos.includes(tipoServicio)) {
        return res.status(400).json({
          success: false,
          message: "Tipo de establecimiento no válido.",
        });
      }

      if (!/^\d{5}$/.test(codigoPostal)) {
        return res.status(400).json({
          success: false,
          message:
            "El código postal debe contener 5 dígitos.",
        });
      }

      if (
        typeof correo !== "string" ||
        correo.trim().length > 150 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo.trim())
      ) {
        return res.status(400).json({
          success: false,
          message: "Escribe un correo válido de hasta 150 caracteres.",
        });
      }

      if (
        typeof password !== "string" ||
        [...password].length < 15
      ) {
        return res.status(400).json({
          success: false,
          message: "La contraseña debe tener al menos 15 caracteres.",
        });
      }

      if (Buffer.byteLength(password, "utf8") > 72) {
        return res.status(400).json({
          success: false,
          message: "La contraseña es demasiado larga. Usa una más corta.",
        });
      }

      // Veterinaria o negocio mixto:
      // requiere responsable y cédula.
      if (
        ["VETERINARIA", "AMBAS"].includes(tipoServicio) &&
        (!nombreResponsable || !cedulaProfesional)
      ) {
        return res.status(400).json({
          success: false,
          message:
            "Las veterinarias deben indicar al responsable veterinario y su cédula profesional.",
        });
      }

      // Estética:
      // requiere fotografía del establecimiento.
      if (
        tipoServicio === "ESTETICA" &&
        !req.files?.evidencia?.[0]
      ) {
        return res.status(400).json({
          success: false,
          message:
            "La estética debe adjuntar una fotografía del establecimiento.",
        });
      }

      // Revisar correo duplicado
      const usuarioExistente = await client.query(
        `
        SELECT id
        FROM usuarios_negocio
        WHERE LOWER(correo) = LOWER($1)
        LIMIT 1
        `,
        [correo.trim()]
      );

      if (usuarioExistente.rowCount > 0) {
        return res.status(409).json({
          success: false,
          message:
            "Ya existe una cuenta registrada con ese correo.",
        });
      }

      await client.query("BEGIN");

      // ==========================================
      // CREAR NEGOCIO
      // ==========================================

      const negocioResult = await client.query(
        `
        INSERT INTO configuracion_negocio (
          nombre_establecimiento,
          tipo_servicio,
          telefono_whatsapp,
          direccion,
          codigo_postal,
          correo_contacto,
          descripcion,
          latitud,
          longitud,
          activo_directorio
        )
        VALUES (
          $1, $2, $3, $4, $5,
          $6, $7, $8, $9, FALSE
        )
        RETURNING id
        `,
        [
          nombreEstablecimiento.trim(),
          tipoServicio,
          telefonoWhatsapp.trim(),
          direccion.trim(),
          codigoPostal.trim(),
          correoContacto.trim().toLowerCase(),
          descripcion?.trim() || null,
          latitud || null,
          longitud || null,
        ]
      );

      const idNegocio = negocioResult.rows[0].id;

      // ==========================================
      // SUBIR LOGO
      // ==========================================

      let logoUrl = null;

      if (req.files?.logo?.[0]) {
        const resultadoLogo =
          await subirArchivoASupabase(
            req.files.logo[0],
            "logos-negocios",
            `negocio-${idNegocio}`,
            true
          );

        logoPath = resultadoLogo.path;
        logoUrl = resultadoLogo.publicUrl;

        await client.query(
          `
          UPDATE configuracion_negocio
          SET logo_url = $1
          WHERE id = $2
          `,
          [logoUrl, idNegocio]
        );
      }

      // ==========================================
      // SUBIR EVIDENCIA PRIVADA
      // ==========================================

      if (req.files?.evidencia?.[0]) {
        const resultadoEvidencia =
          await subirArchivoASupabase(
            req.files.evidencia[0],
            "evidencias-negocios",
            `negocio-${idNegocio}`,
            false
          );

        evidenciaPath = resultadoEvidencia.path;
      }

      // ==========================================
      // CONTRASEÑA CIFRADA
      // ==========================================

      const passwordHash = await bcrypt.hash(
        password,
        12
      );

      const usuarioResult = await client.query(
        `
        INSERT INTO usuarios_negocio (
          id_negocio,
          correo,
          password_hash,
          correo_verificado,
          dos_pasos_activo,
          activo
        )
        VALUES ($1, $2, $3, FALSE, FALSE, TRUE)
        RETURNING id
        `,
        [
          idNegocio,
          correo.trim().toLowerCase(),
          passwordHash,
        ]
      );

      // ==========================================
      // VERIFICACIÓN DEL NEGOCIO
      // ==========================================

      await client.query(
        `
        INSERT INTO verificacion_negocio (
          id_negocio,
          estado,
          nombre_responsable,
          cedula_profesional,
          foto_establecimiento_url
        )
        VALUES ($1, 'PENDIENTE', $2, $3, $4)
        `,
        [
          idNegocio,
          nombreResponsable?.trim() || null,
          cedulaProfesional?.trim() || null,
          evidenciaPath,
        ]
      );

      // ==========================================
      // RED Y ACCESO DE PROPIETARIO
      // ==========================================

      const redResult = await client.query(
        `
        INSERT INTO public.redes_negocio (nombre)
        VALUES ($1)
        RETURNING id
        `,
        [nombreEstablecimiento.trim()]
      );

      const idRed = redResult.rows[0].id;

      await client.query(
        `
        INSERT INTO public.redes_sucursales (
          id_red,
          id_negocio,
          es_principal
        )
        VALUES ($1, $2, TRUE)
        `,
        [idRed, idNegocio]
      );

      await client.query(
        `
        INSERT INTO public.redes_propietarios (
          id_red,
          id_usuario,
          activo
        )
        VALUES ($1, $2, TRUE)
        `,
        [idRed, usuarioResult.rows[0].id]
      );

      await client.query("COMMIT");

      let correoEnviado = true;

      try {
        await crearYEnviarCodigoVerificacion(
          correo.trim().toLowerCase(),
          client
        );
      } catch (emailError) {
        correoEnviado = false;

        console.error(
          "⚠️ El negocio se registró, pero no se pudo enviar el correo:",
          emailError.message
        );
      }

      return res.status(201).json({
        success: true,
        message: correoEnviado
          ? "Solicitud registrada. Revisa tu correo para verificar tu cuenta."
          : "Solicitud registrada, pero no pudimos enviar el código. Puedes solicitar uno nuevo.",
        data: {
          idNegocio,
          idUsuario: usuarioResult.rows[0].id,
          estado: "PENDIENTE",
          activoDirectorio: false,
          correoVerificacionEnviado: correoEnviado,
        },
      });

    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {}

      // Si falló la BD después de subir archivos,
      // eliminamos los archivos huérfanos.
      if (logoPath) {
        await supabase.storage
          .from("logos-negocios")
          .remove([logoPath])
          .catch(() => {});
      }

      if (evidenciaPath) {
        await supabase.storage
          .from("evidencias-negocios")
          .remove([evidenciaPath])
          .catch(() => {});
      }

      if (
        error.code === "23505" &&
        error.constraint === "idx_usuarios_negocio_correo"
      ) {
        return res.status(409).json({
          success: false,
          message:
            "Ya existe una cuenta registrada con ese correo.",
        });
      }

      console.error(
        "❌ Error en registro de negocio:",
        error.message
      );

      return res.status(500).json({
        success: false,
        message:
          "No fue posible completar el registro.",
      });
    } finally {
      client.release();
    }
  }
);

const crearYEnviarCodigoVerificacion =
  require("./routes/verificacionCorreo")(
    app,
    {
      pool,
      bcrypt,
      crypto,
      emailTransporter,
    }
  );

const { requireSesion, requireSesionConArchivos, requireNegocioAprobado } =
  require('./routes/autenticacion')(app, {
    pool,
    bcrypt,
    crypto,
    allowedOrigins,
  });

const {
  obtenerSesionClienteOpcional: obtenerSesionClienteActual,
  SQL_ESQUEMA_CLIENTES,
} = require('./routes/autenticacionCliente')(app, {
  pool,
  bcrypt,
  crypto,
  allowedOrigins,
});

const { requirePropietario, requireSucursal } =
    require('./routes/propietario')(app, {
    pool,
    requireSesion,
    requireSesionConArchivos,
    supabase,
    subirArchivoASupabase,
  });

require('./routes/productosPrivados')(app, {
  pool,
  requireSesion,
  requirePropietario,
  requireSucursal,
});

  require('./routes/autenticacionAdmin')(app, {
  pool,
  bcrypt,
  crypto,
  allowedOrigins,
});

  require('./routes/solicitudesAdmin')(app, { pool, supabase });

  require('./routes/asistenteIA')(app, {
    pool,
    requireSesion,
    obtenerCorreoContacto,
    obtenerSesionClienteOpcional: obtenerSesionClienteActual,
  });

/* =========================================================
   404 PARA RUTAS API INEXISTENTES
   ========================================================= */

app.use('/api', (req, res) => {
  res.status(404).json({
    success: false,
    message: 'Endpoint no encontrado',
  });
});

/* =========================================================
   FRONTEND COMPILADO (REACT + VITE)
   ========================================================= */

const frontendDistPath = path.join(__dirname, 'frontend', 'dist');

app.use(express.static(frontendDistPath));

app.get(/^(?!\/api).*/, (req, res) => {
  res.sendFile(path.join(frontendDistPath, 'index.html'));
});

/* =========================================================
   MANEJO GENERAL DE ERRORES
   ========================================================= */

app.use((error, req, res, next) => {
  if (error?.name === 'MulterError') {
    const esPeso = error.code === 'LIMIT_FILE_SIZE';
    return res.status(esPeso ? 413 : 400).json({
      success: false,
      message: esPeso
        ? 'El archivo excede el tamaño máximo permitido de 5 MB.'
        : 'Error al procesar los archivos adjuntos.',
    });
  }

  if (error instanceof SyntaxError && error.status === 400 && 'body' in error) {
    return res.status(400).json({
      success: false,
      message: 'El cuerpo JSON de la petición tiene un formato inválido.',
    });
  }

  const status = error.status || 500;
  if (status >= 500) {
    console.error('Error interno:', error.message);
  }

  return res.status(status).json({
    success: false,
    message: status < 500 ? error.message : 'Error interno del servidor.',
  });
});

/* =========================================================
   SERVIDOR
   ========================================================= */

async function startServer() {
  if (
    !process.env.DATABASE_URL ||
    process.env.DATABASE_URL.includes('USUARIO:CONTRASENA@HOST')
  ) {
    console.error(
      '❌ Falta configurar DATABASE_URL con credenciales reales en VetsTec_Serv_Web/.env (reemplaza los valores de ejemplo de Supabase/PostgreSQL).'
    );
    process.exit(1);
  }

  try {
    await pool.query('SELECT 1');

    // Permite registrar decisiones desde cualquier estado y desbloquea cuentas
    // registradas antes de que el alta creara su red de propietario automáticamente.
    await pool
      .query(`
        DO $$
        DECLARE
          rec RECORD;
          nueva_red BIGINT;
        BEGIN
          IF to_regclass('public.historial_revision_negocio') IS NOT NULL THEN
            ALTER TABLE public.historial_revision_negocio
              DROP CONSTRAINT IF EXISTS historial_revision_negocio_estado_anterior_check,
              DROP CONSTRAINT IF EXISTS historial_revision_negocio_estado_nuevo_check;
            ALTER TABLE public.historial_revision_negocio
              ADD CONSTRAINT historial_revision_negocio_estado_anterior_check
                CHECK (estado_anterior IN ('PENDIENTE', 'APROBADO', 'RECHAZADO', 'SUSPENDIDO')),
              ADD CONSTRAINT historial_revision_negocio_estado_nuevo_check
                CHECK (estado_nuevo IN ('PENDIENTE', 'APROBADO', 'RECHAZADO', 'SUSPENDIDO'));
          END IF;

          IF to_regclass('public.redes_negocio') IS NOT NULL
             AND to_regclass('public.redes_sucursales') IS NOT NULL
             AND to_regclass('public.redes_propietarios') IS NOT NULL THEN
            FOR rec IN
              SELECT DISTINCT ON (n.id)
                n.id AS id_negocio,
                n.nombre_establecimiento,
                u.id AS id_usuario
              FROM public.configuracion_negocio n
              JOIN public.usuarios_negocio u ON u.id_negocio = n.id
              LEFT JOIN public.redes_sucursales s ON s.id_negocio = n.id
              WHERE s.id_negocio IS NULL
              ORDER BY n.id, u.correo_verificado DESC, u.activo DESC, u.id ASC
            LOOP
              INSERT INTO public.redes_negocio (nombre)
              VALUES (COALESCE(NULLIF(BTRIM(rec.nombre_establecimiento), ''), 'Negocio ' || rec.id_negocio))
              RETURNING id INTO nueva_red;

              INSERT INTO public.redes_sucursales (id_red, id_negocio, es_principal)
              VALUES (nueva_red, rec.id_negocio, TRUE)
              ON CONFLICT (id_negocio) DO NOTHING;

              INSERT INTO public.redes_propietarios (id_red, id_usuario, activo)
              VALUES (nueva_red, rec.id_usuario, TRUE)
              ON CONFLICT (id_red) DO NOTHING;
            END LOOP;
          END IF;
        END $$;
      `)
      .catch((err) => {
        console.warn('Aviso en verificación inicial de tablas:', err.message);
      });

    await pool
      .query(SQL_ESQUEMA_CLIENTES)
      .catch((err) => {
        console.warn('Aviso al verificar tablas de clientes:', err.message);
      });

    console.log(
      '✅ PostgreSQL conectado correctamente'
    );

    app.listen(PORT, () => {
      console.log(
        `🐾 VetStec API: http://localhost:${PORT}`
      );
    });
  } catch (error) {
    console.error(
      '❌ No fue posible conectar con PostgreSQL'
    );

    console.error(error.message);

    process.exit(1);
  }
}

startServer();