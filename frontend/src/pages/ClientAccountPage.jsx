import { useCallback, useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useClientAuth } from '../context/ClientAuthContext';
import { clientAuthApi } from '../lib/clientAuthApi';

function formatearFechaCorta(fechaStr) {
  if (!fechaStr) return '';
  const d = new Date(`${String(fechaStr).slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return fechaStr;
  return new Intl.DateTimeFormat('es-MX', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

function formatearTel(raw) {
  const d = String(raw || '').replace(/\D/g, '');
  if (d.length === 10) return `${d.slice(0, 2)} ${d.slice(2, 6)} ${d.slice(6)}`;
  return raw || '';
}

function buildWhatsAppUrl(rawPhone, text) {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits) return '';
  const mxPhone = digits.length === 10 ? `52${digits}` : digits;
  return `https://wa.me/${mxPhone}?text=${encodeURIComponent(text)}`;
}

function obtenerMetaEstadoCita(item) {
  const estadoCita = item.estado_cita;
  const estadoSol = item.estado_solicitud;

  if (estadoCita === 'COMPLETADA' || estadoCita === 'FINALIZADA') {
    return { texto: 'Atendida', clase: 'done', icono: '🏁' };
  }
  if (estadoCita === 'CANCELADA' || estadoSol === 'CANCELADA' || estadoSol === 'RECHAZADA') {
    return { texto: 'Cancelada', clase: 'cancelled', icono: '✕' };
  }
  if (item.id_cita_confirmada) {
    return { texto: 'Confirmada por la clínica', clase: 'confirmed', icono: '✓' };
  }
  return { texto: 'Pendiente de confirmar', clase: 'pending', icono: '⏳' };
}

const ICONOS_ESPECIE = {
  Perro: '🐶',
  Gato: '🐱',
  Otro: '🐾',
};

export default function ClientAccountPage() {
  const {
    estadoCliente,
    cliente,
    actualizarPerfilCliente,
    cerrarSesionCliente,
  } = useClientAuth();

  const [tab, setTab] = useState('citas');
  const [citas, setCitas] = useState([]);
  const [mascotas, setMascotas] = useState([]);
  const [cargandoDatos, setCargandoDatos] = useState(true);
  const [errorCarga, setErrorCarga] = useState('');
  const [mensajeOk, setMensajeOk] = useState('');

  // Formulario nueva mascota
  const [mostrarFormMascota, setMostrarFormMascota] = useState(false);
  const [nombreMascota, setNombreMascota] = useState('');
  const [especie, setEspecie] = useState('Perro');
  const [raza, setRaza] = useState('');
  const [edadAprox, setEdadAprox] = useState('');
  const [notasMascota, setNotasMascota] = useState('');
  const [guardandoMascota, setGuardandoMascota] = useState(false);

  // Edición de perfil
  const [editandoPerfil, setEditandoPerfil] = useState(false);
  const [nombrePerfil, setNombrePerfil] = useState('');
  const [telefonoPerfil, setTelefonoPerfil] = useState('');
  const [guardandoPerfil, setGuardandoPerfil] = useState(false);

  const cargarPortal = useCallback(async () => {
    setCargandoDatos(true);
    setErrorCarga('');
    try {
      const [listaCitas, listaMascotas] = await Promise.all([
        clientAuthApi('citas'),
        clientAuthApi('mascotas'),
      ]);
      setCitas(Array.isArray(listaCitas) ? listaCitas : []);
      setMascotas(Array.isArray(listaMascotas) ? listaMascotas : []);
    } catch (err) {
      setErrorCarga(err.message || 'No pudimos cargar tu información.');
    } finally {
      setCargandoDatos(false);
    }
  }, []);

  useEffect(() => {
    if (estadoCliente === 'autenticado') {
      cargarPortal();
    }
  }, [estadoCliente, cargarPortal]);

  if (estadoCliente === 'cargando') {
    return (
      <section className="client-portal-page">
        <div className="container">
          <div className="client-portal-loading">Cargando tu cuenta…</div>
        </div>
      </section>
    );
  }

  if (estadoCliente !== 'autenticado' || !cliente) {
    return <Navigate to="/acceso" replace />;
  }

  async function handleAgregarMascota(e) {
    e.preventDefault();
    if (!nombreMascota.trim() || guardandoMascota) return;
    setGuardandoMascota(true);
    setErrorCarga('');
    setMensajeOk('');
    try {
      const nueva = await clientAuthApi('mascotas', {
        method: 'POST',
        datos: {
          nombre: nombreMascota.trim(),
          especie,
          raza: raza.trim(),
          edadAprox: edadAprox.trim(),
          notas: notasMascota.trim(),
        },
      });
      setMascotas((prev) => [...prev, nueva]);
      setNombreMascota('');
      setRaza('');
      setEdadAprox('');
      setNotasMascota('');
      setMostrarFormMascota(false);
      setMensajeOk(`¡${nueva.nombre} quedó registrada en tus mascotas!`);
    } catch (err) {
      setErrorCarga(err.message);
    } finally {
      setGuardandoMascota(false);
    }
  }

  async function handleEliminarMascota(masc) {
    if (!window.confirm(`¿Deseas quitar a "${masc.nombre}" de tu lista de mascotas?`)) {
      return;
    }
    setErrorCarga('');
    try {
      await clientAuthApi(`mascotas/${masc.id}`, { method: 'DELETE' });
      setMascotas((prev) => prev.filter((m) => m.id !== masc.id));
    } catch (err) {
      setErrorCarga(err.message);
    }
  }

  async function handleCancelarCita(item) {
    if (
      !window.confirm(
        `¿Seguro que deseas cancelar la solicitud de cita para ${item.nombre_mascota} en ${item.nombre_establecimiento}?`
      )
    ) {
      return;
    }
    setErrorCarga('');
    setMensajeOk('');
    try {
      await clientAuthApi(`citas/${item.id}/cancelar`, {
        method: 'POST',
        datos: {},
      });
      setMensajeOk('Solicitud de cita cancelada correctamente.');
      await cargarPortal();
    } catch (err) {
      setErrorCarga(err.message);
    }
  }

  async function handleGuardarPerfil(e) {
    e.preventDefault();
    setGuardandoPerfil(true);
    setErrorCarga('');
    setMensajeOk('');
    try {
      await actualizarPerfilCliente({
        nombre: nombrePerfil.trim(),
        telefono: telefonoPerfil.replace(/\D/g, ''),
      });
      setEditandoPerfil(false);
      setMensajeOk('Tus datos de contacto se actualizaron correctamente.');
    } catch (err) {
      setErrorCarga(err.message);
    } finally {
      setGuardandoPerfil(false);
    }
  }

  const citasActivas = citas.filter((c) => {
    const meta = obtenerMetaEstadoCita(c);
    return meta.clase === 'pending' || meta.clase === 'confirmed';
  });

  return (
    <section className="client-portal-page" aria-labelledby="client-portal-title">
      <div className="container client-portal-container">
        <header className="client-hero-card">
          <div className="client-hero-main">
            <span className="eyebrow">Cuenta de dueño de mascota</span>
            <h1 id="client-portal-title">¡Hola, {cliente.nombre}! 🐾</h1>
            <p className="client-hero-meta">
              <span>✉️ {cliente.correo}</span>
              <span>📱 {formatearTel(cliente.telefono)}</span>
            </p>
          </div>

          <div className="client-hero-actions">
            <Link to="/directorio" className="button button-primary">
              + Agendar nueva cita
            </Link>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => {
                setNombrePerfil(cliente.nombre);
                setTelefonoPerfil(cliente.telefono);
                setEditandoPerfil((v) => !v);
              }}
            >
              {editandoPerfil ? 'Cancelar edición' : 'Editar teléfono / nombre'}
            </button>
            <button
              type="button"
              className="client-logout-btn"
              onClick={cerrarSesionCliente}
            >
              Cerrar sesión
            </button>
          </div>
        </header>

        {editandoPerfil && (
          <form className="client-inline-card" onSubmit={handleGuardarPerfil}>
            <h3>Actualizar mis datos de contacto</h3>
            <div className="client-form-grid">
              <div className="login-field">
                <label htmlFor="perfil-nombre">Nombre completo</label>
                <input
                  id="perfil-nombre"
                  type="text"
                  required
                  maxLength={120}
                  value={nombrePerfil}
                  onChange={(e) => setNombrePerfil(e.target.value)}
                />
              </div>
              <div className="login-field">
                <label htmlFor="perfil-telefono">Teléfono / WhatsApp (10 dígitos)</label>
                <input
                  id="perfil-telefono"
                  type="tel"
                  required
                  maxLength={14}
                  value={telefonoPerfil}
                  onChange={(e) => setTelefonoPerfil(e.target.value)}
                />
              </div>
            </div>
            <div className="client-form-actions">
              <button type="submit" className="button button-primary" disabled={guardandoPerfil}>
                {guardandoPerfil ? 'Guardando…' : 'Guardar cambios'}
              </button>
            </div>
          </form>
        )}

        {mensajeOk && (
          <div className="client-feedback success" role="status">
            ✓ {mensajeOk}
          </div>
        )}
        {errorCarga && (
          <div className="client-feedback error" role="alert">
            ⚠️ {errorCarga}
          </div>
        )}

        <div className="client-tabs-bar" role="tablist" aria-label="Secciones de mi cuenta">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'citas'}
            className={`client-tab-btn ${tab === 'citas' ? 'active' : ''}`}
            onClick={() => setTab('citas')}
          >
            📅 Mis Citas ({citasActivas.length} activa{citasActivas.length === 1 ? '' : 's'})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'mascotas'}
            className={`client-tab-btn ${tab === 'mascotas' ? 'active' : ''}`}
            onClick={() => setTab('mascotas')}
          >
            🐶 Mis Mascotas ({mascotas.length})
          </button>
        </div>

        {cargandoDatos ? (
          <div className="client-portal-loading">Consultando tus citas y mascotas…</div>
        ) : tab === 'citas' ? (
          <div className="client-section-body">
            {citas.length === 0 ? (
              <div className="client-empty-state">
                <span className="client-empty-icon">📅</span>
                <h3>Aún no tienes citas registradas</h3>
                <p>
                  Explora el Directorio de veterinarias y estéticas verificadas para solicitar tu primera cita en segundos.
                </p>
                <Link to="/directorio" className="button button-primary">
                  Explorar Directorio
                </Link>
              </div>
            ) : (
              <div className="client-appointments-grid">
                {citas.map((item) => {
                  const meta = obtenerMetaEstadoCita(item);
                  const fechaFinal = item.fecha_programada || item.fecha_solicitada;
                  const horaFinal = item.hora_programada || item.hora_solicitada;
                  const puedeCancelar =
                    meta.clase === 'pending' && !item.id_cita_confirmada;

                  return (
                    <article key={item.id} className="client-appointment-card">
                      <div className="client-appointment-top">
                        <div>
                          <span className={`client-status-pill ${meta.clase}`}>
                            {meta.icono} {meta.texto}
                          </span>
                          <h3>{item.nombre_establecimiento}</h3>
                          <p className="client-clinic-address">
                            📍 {item.direccion || 'Dirección registrada'}
                            {item.codigo_postal ? ` · CP ${item.codigo_postal}` : ''}
                          </p>
                        </div>
                      </div>

                      <div className="client-appointment-details">
                        <div>
                          <span>Mascota</span>
                          <strong>🐾 {item.nombre_mascota}</strong>
                        </div>
                        <div>
                          <span>Fecha</span>
                          <strong>{formatearFechaCorta(fechaFinal)}</strong>
                        </div>
                        <div>
                          <span>Horario</span>
                          <strong>{horaFinal} hrs</strong>
                        </div>
                        {item.nombre_servicio && (
                          <div>
                            <span>Servicio asignado</span>
                            <strong>{item.nombre_servicio}</strong>
                          </div>
                        )}
                        {item.especialista && (
                          <div>
                            <span>Atiende</span>
                            <strong>{item.especialista}</strong>
                          </div>
                        )}
                      </div>

                      <div className="client-appointment-actions">
                        {item.telefono_whatsapp && meta.clase !== 'cancelled' && (
                          <a
                            href={buildWhatsAppUrl(
                              item.telefono_whatsapp,
                              `Hola ${item.nombre_establecimiento}, soy ${cliente.nombre}. Les escribo por la cita de *${item.nombre_mascota}* para el ${formatearFechaCorta(
                                fechaFinal
                              )} a las ${horaFinal}.`
                            )}
                            target="_blank"
                            rel="noreferrer"
                            className="button button-whatsapp"
                          >
                            💬 WhatsApp clínica
                          </a>
                        )}

                        {puedeCancelar && (
                          <button
                            type="button"
                            className="client-cancel-btn"
                            onClick={() => handleCancelarCita(item)}
                          >
                            Cancelar solicitud
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="client-section-body">
            <div className="client-pets-header">
              <div>
                <h2>Mis mascotas guardadas</h2>
                <p>Selecciona tus mascotas con un clic al solicitar citas en el Directorio.</p>
              </div>
              <button
                type="button"
                className="button button-primary"
                onClick={() => setMostrarFormMascota((v) => !v)}
              >
                {mostrarFormMascota ? 'Cerrar formulario' : '+ Agregar mascota'}
              </button>
            </div>

            {mostrarFormMascota && (
              <form className="client-inline-card" onSubmit={handleAgregarMascota}>
                <h3>Registrar mascota</h3>
                <div className="client-form-grid">
                  <div className="login-field">
                    <label htmlFor="masc-nombre">Nombre de la mascota *</label>
                    <input
                      id="masc-nombre"
                      type="text"
                      required
                      maxLength={80}
                      placeholder="Ej. Milo, Luna…"
                      value={nombreMascota}
                      onChange={(e) => setNombreMascota(e.target.value)}
                    />
                  </div>
                  <div className="login-field">
                    <label htmlFor="masc-especie">Especie *</label>
                    <select
                      id="masc-especie"
                      value={especie}
                      onChange={(e) => setEspecie(e.target.value)}
                    >
                      <option value="Perro">Perro 🐶</option>
                      <option value="Gato">Gato 🐱</option>
                      <option value="Otro">Otro 🐾</option>
                    </select>
                  </div>
                  <div className="login-field">
                    <label htmlFor="masc-raza">Raza (opcional)</label>
                    <input
                      id="masc-raza"
                      type="text"
                      maxLength={80}
                      placeholder="Ej. Mestizo, Schnauzer, Siamés…"
                      value={raza}
                      onChange={(e) => setRaza(e.target.value)}
                    />
                  </div>
                  <div className="login-field">
                    <label htmlFor="masc-edad">Edad aproximada (opcional)</label>
                    <input
                      id="masc-edad"
                      type="text"
                      maxLength={40}
                      placeholder="Ej. 2 años, 6 meses…"
                      value={edadAprox}
                      onChange={(e) => setEdadAprox(e.target.value)}
                    />
                  </div>
                </div>
                <div className="login-field" style={{ marginTop: '10px' }}>
                  <label htmlFor="masc-notas">Notas o cuidados especiales (opcional)</label>
                  <input
                    id="masc-notas"
                    type="text"
                    maxLength={250}
                    placeholder="Ej. Nervioso en el baño, alergia a pollo…"
                    value={notasMascota}
                    onChange={(e) => setNotasMascota(e.target.value)}
                  />
                </div>
                <div className="client-form-actions">
                  <button type="submit" className="button button-primary" disabled={guardandoMascota}>
                    {guardandoMascota ? 'Guardando…' : 'Guardar mascota'}
                  </button>
                </div>
              </form>
            )}

            {mascotas.length === 0 ? (
              <div className="client-empty-state">
                <span className="client-empty-icon">🐶</span>
                <h3>Todavía no has registrado mascotas</h3>
                <p>Agrega a tus compañeros peludos para seleccionarlos rápido cada vez que agendes cita.</p>
              </div>
            ) : (
              <div className="client-pets-grid">
                {mascotas.map((m) => (
                  <article key={m.id} className="client-pet-card">
                    <div className="client-pet-avatar" aria-hidden="true">
                      {ICONOS_ESPECIE[m.especie] || '🐾'}
                    </div>
                    <div className="client-pet-info">
                      <h3>{m.nombre}</h3>
                      <p>
                        <strong>{m.especie}</strong>
                        {m.raza ? ` · ${m.raza}` : ''}
                        {m.edad_aprox ? ` · ${m.edad_aprox}` : ''}
                      </p>
                      {m.notas && <small>{m.notas}</small>}
                    </div>
                    <button
                      type="button"
                      className="client-pet-delete"
                      onClick={() => handleEliminarMascota(m)}
                      aria-label={`Eliminar a ${m.nombre}`}
                      title="Quitar mascota"
                    >
                      Eliminar
                    </button>
                  </article>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
