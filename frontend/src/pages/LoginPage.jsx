import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useClientAuth } from '../context/ClientAuthContext';

export default function LoginPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { estado, iniciarSesion } = useAuth();
  const {
    estadoCliente,
    iniciarSesionCliente,
    registrarCliente,
  } = useClientAuth();

  const tipoInicial =
    searchParams.get('tipo') === 'negocio' ? 'negocio' : 'cliente';
  const modoClienteInicial =
    searchParams.get('modo') === 'registro' ? 'registro' : 'login';

  const [tipoAcceso, setTipoAcceso] = useState(tipoInicial);
  const [modoCliente, setModoCliente] = useState(modoClienteInicial);

  // Estado formulario establecimiento
  const [correo, setCorreo] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState('');
  const [sinVerificar, setSinVerificar] = useState(false);
  const [espera, setEspera] = useState(0);
  const enviando = useRef(false);
  const correoInput = useRef(null);
  const passwordInput = useRef(null);

  // Estado formulario cliente (login / registro)
  const [cliNombre, setCliNombre] = useState('');
  const [cliCorreo, setCliCorreo] = useState('');
  const [cliTelefono, setCliTelefono] = useState('');
  const [cliPassword, setCliPassword] = useState('');
  const [cliShowPassword, setCliShowPassword] = useState(false);
  const [cliMascota, setCliMascota] = useState('');
  const [cliEspecie, setCliEspecie] = useState('Perro');
  const [cliOcupado, setCliOcupado] = useState(false);
  const [cliError, setCliError] = useState('');

  useEffect(() => {
    if (espera <= 0) return;
    const timer = setTimeout(() => setEspera((valor) => Math.max(0, valor - 1)), 1000);
    return () => clearTimeout(timer);
  }, [espera]);

  if (tipoAcceso === 'negocio' && estado === 'autenticado') {
    return <Navigate to="/panel" replace />;
  }
  if (tipoAcceso === 'cliente' && estadoCliente === 'autenticado') {
    const redirect = searchParams.get('volver') || '/mi-cuenta';
    return <Navigate to={redirect.startsWith('/') ? redirect : '/mi-cuenta'} replace />;
  }

  function cambiarTipo(nuevoTipo) {
    setTipoAcceso(nuevoTipo);
    setError('');
    setCliError('');
    setSearchParams(nuevoTipo === 'negocio' ? { tipo: 'negocio' } : {}, { replace: true });
  }

  async function handleSubmitNegocio(event) {
    event.preventDefault();
    if (enviando.current || espera > 0 || estado === 'cargando') return;
    setError('');
    setSinVerificar(false);
    const email = correo.trim().toLowerCase();
    if (
      email.length > 150 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      correoInput.current?.validity.typeMismatch
    ) {
      setError('Escribe un correo válido.');
      correoInput.current?.focus();
      return;
    }
    if (!password) {
      setError('Escribe tu contraseña.');
      passwordInput.current?.focus();
      return;
    }
    enviando.current = true;
    setOcupado(true);
    try {
      await iniciarSesion(email, password);
    } catch (fallo) {
      setError(fallo.message);
      setSinVerificar(fallo.code === 'CORREO_NO_VERIFICADO');
      if (fallo.retryAfter > 0) setEspera(Math.ceil(fallo.retryAfter));
    } finally {
      setPassword('');
      setShowPassword(false);
      enviando.current = false;
      setOcupado(false);
    }
  }

  async function handleSubmitCliente(event) {
    event.preventDefault();
    if (cliOcupado) return;
    setCliError('');

    const email = cliCorreo.trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setCliError('Escribe un correo electrónico válido.');
      return;
    }

    if (modoCliente === 'registro') {
      if (cliNombre.trim().length < 2) {
        setCliError('Escribe tu nombre completo.');
        return;
      }
      const tel = cliTelefono.replace(/\D/g, '');
      if (tel.length !== 10) {
        setCliError('Ingresa un número de teléfono o WhatsApp de 10 dígitos.');
        return;
      }
      if ([...cliPassword].length < 8) {
        setCliError('La contraseña debe tener al menos 8 caracteres.');
        return;
      }
    } else if (!cliPassword) {
      setCliError('Escribe tu contraseña.');
      return;
    }

    setCliOcupado(true);
    try {
      if (modoCliente === 'registro') {
        await registrarCliente({
          nombre: cliNombre.trim(),
          correo: email,
          telefono: cliTelefono.replace(/\D/g, ''),
          password: cliPassword,
          nombreMascota: cliMascota.trim(),
          especieMascota: cliEspecie,
        });
      } else {
        await iniciarSesionCliente(email, cliPassword);
      }
    } catch (err) {
      setCliError(err.message || 'No fue posible completar el acceso.');
    } finally {
      setCliOcupado(false);
    }
  }

  return (
    <section className="login-page" aria-labelledby="login-title">
      <div className="container login-container">
        <div className="login-card">
          <div className="auth-role-switcher" role="tablist" aria-label="Tipo de cuenta">
            <button
              type="button"
              role="tab"
              aria-selected={tipoAcceso === 'cliente'}
              className={`auth-role-tab ${tipoAcceso === 'cliente' ? 'active' : ''}`}
              onClick={() => cambiarTipo('cliente')}
            >
              🐾 Dueño de mascota
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tipoAcceso === 'negocio'}
              className={`auth-role-tab ${tipoAcceso === 'negocio' ? 'active' : ''}`}
              onClick={() => cambiarTipo('negocio')}
            >
              🏥 Mi establecimiento
            </button>
          </div>

          {tipoAcceso === 'cliente' ? (
            <>
              <div className="login-heading">
                <span className="eyebrow">Cuenta para dueños de mascotas</span>
                <h1 id="login-title">
                  {modoCliente === 'registro' ? 'Crear mi cuenta' : 'Iniciar sesión'}
                </h1>
                <p>
                  {modoCliente === 'registro'
                    ? 'Registra tu cuenta gratis para guardar tus mascotas y consultar el estado de tus citas.'
                    : 'Entra para revisar tus citas, confirmar horarios y gestionar tus mascotas.'}
                </p>
              </div>

              <div className="auth-submode-toggle">
                <button
                  type="button"
                  className={modoCliente === 'login' ? 'active' : ''}
                  onClick={() => {
                    setModoCliente('login');
                    setCliError('');
                  }}
                >
                  Ya tengo cuenta
                </button>
                <button
                  type="button"
                  className={modoCliente === 'registro' ? 'active' : ''}
                  onClick={() => {
                    setModoCliente('registro');
                    setCliError('');
                  }}
                >
                  Crear cuenta gratis
                </button>
              </div>

              <form className="login-form" onSubmit={handleSubmitCliente} noValidate aria-busy={cliOcupado}>
                {modoCliente === 'registro' && (
                  <>
                    <div className="login-field">
                      <label htmlFor="cli-nombre">Nombre completo *</label>
                      <input
                        id="cli-nombre"
                        type="text"
                        required
                        maxLength={120}
                        placeholder="Ej. Ana López"
                        value={cliNombre}
                        disabled={cliOcupado}
                        onChange={(e) => {
                          setCliNombre(e.target.value);
                          setCliError('');
                        }}
                      />
                    </div>

                    <div className="login-field">
                      <label htmlFor="cli-tel">Teléfono / WhatsApp (10 dígitos) *</label>
                      <input
                        id="cli-tel"
                        type="tel"
                        required
                        maxLength={14}
                        placeholder="55 1234 5678"
                        value={cliTelefono}
                        disabled={cliOcupado}
                        onChange={(e) => {
                          setCliTelefono(e.target.value);
                          setCliError('');
                        }}
                      />
                    </div>
                  </>
                )}

                <div className="login-field">
                  <label htmlFor="cli-email">Correo electrónico *</label>
                  <input
                    id="cli-email"
                    type="email"
                    autoComplete="email"
                    required
                    maxLength={150}
                    placeholder="tucorreo@ejemplo.com"
                    value={cliCorreo}
                    disabled={cliOcupado}
                    onChange={(e) => {
                      setCliCorreo(e.target.value);
                      setCliError('');
                    }}
                  />
                </div>

                <div className="login-field">
                  <label htmlFor="cli-password">
                    Contraseña * {modoCliente === 'registro' ? '(mínimo 8 caracteres)' : ''}
                  </label>
                  <div className="login-password">
                    <input
                      id="cli-password"
                      type={cliShowPassword ? 'text' : 'password'}
                      autoComplete={modoCliente === 'registro' ? 'new-password' : 'current-password'}
                      required
                      value={cliPassword}
                      disabled={cliOcupado}
                      onChange={(e) => {
                        setCliPassword(e.target.value);
                        setCliError('');
                      }}
                    />
                    <button
                      className="login-password-toggle"
                      type="button"
                      disabled={cliOcupado}
                      onClick={() => setCliShowPassword((v) => !v)}
                    >
                      {cliShowPassword ? 'Ocultar' : 'Mostrar'}
                    </button>
                  </div>
                </div>

                {modoCliente === 'registro' && (
                  <div className="client-reg-pet-optional">
                    <span>🐾 Opcional: registra de una vez a tu primera mascota</span>
                    <div className="client-form-grid">
                      <div className="login-field">
                        <label htmlFor="cli-mascota">Nombre de tu mascota</label>
                        <input
                          id="cli-mascota"
                          type="text"
                          maxLength={80}
                          placeholder="Ej. Milo"
                          value={cliMascota}
                          disabled={cliOcupado}
                          onChange={(e) => setCliMascota(e.target.value)}
                        />
                      </div>
                      <div className="login-field">
                        <label htmlFor="cli-especie">Especie</label>
                        <select
                          id="cli-especie"
                          value={cliEspecie}
                          disabled={cliOcupado}
                          onChange={(e) => setCliEspecie(e.target.value)}
                        >
                          <option value="Perro">Perro 🐶</option>
                          <option value="Gato">Gato 🐱</option>
                          <option value="Otro">Otro 🐾</option>
                        </select>
                      </div>
                    </div>
                  </div>
                )}

                {cliError && (
                  <p className="auth-error" role="alert">
                    {cliError}
                  </p>
                )}

                <button
                  className="button button-primary login-submit"
                  type="submit"
                  disabled={cliOcupado}
                >
                  {cliOcupado
                    ? 'Procesando…'
                    : modoCliente === 'registro'
                      ? 'Crear cuenta y entrar'
                      : 'Iniciar sesión'}
                </button>
              </form>
            </>
          ) : (
            <>
              <div className="login-heading">
                <span className="eyebrow">Acceso para establecimientos</span>
                <h1 id="login-title">Panel de Propietario</h1>
                <p>Entra con el correo y la contraseña que elegiste al registrar tu veterinaria o estética.</p>
              </div>

              <form className="login-form" onSubmit={handleSubmitNegocio} noValidate aria-busy={ocupado}>
                <p className="login-required">Los campos con * son obligatorios.</p>
                <div className="login-field">
                  <label htmlFor="login-email">Correo de acceso *</label>
                  <input
                    ref={correoInput}
                    id="login-email"
                    name="correo"
                    type="email"
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    maxLength={150}
                    required
                    value={correo}
                    disabled={ocupado}
                    placeholder="nombre@ejemplo.com"
                    onChange={(event) => {
                      setCorreo(event.target.value);
                      setError('');
                      setSinVerificar(false);
                    }}
                  />
                </div>
                <div className="login-field">
                  <label htmlFor="login-password">Contraseña *</label>
                  <div className="login-password">
                    <input
                      ref={passwordInput}
                      id="login-password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      required
                      value={password}
                      disabled={ocupado}
                      onChange={(event) => {
                        setPassword(event.target.value);
                        setError('');
                      }}
                    />
                    <button
                      className="login-password-toggle"
                      type="button"
                      disabled={ocupado}
                      onClick={() => setShowPassword((visible) => !visible)}
                      aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                      aria-controls="login-password"
                      aria-pressed={showPassword}
                    >
                      {showPassword ? 'Ocultar' : 'Mostrar'}
                    </button>
                  </div>
                </div>
                {error && (
                  <p className="auth-error" role="alert">
                    {error}
                  </p>
                )}
                {sinVerificar && (
                  <Link className="auth-text-link" to="/registro?verificar=1">
                    Verificar mi correo
                  </Link>
                )}
                {espera > 0 && <p className="auth-help">Puedes intentar de nuevo en {espera} s.</p>}
                <button
                  className="button button-primary login-submit"
                  type="submit"
                  disabled={ocupado || espera > 0 || estado === 'cargando'}
                >
                  {ocupado ? 'Entrando…' : estado === 'cargando' ? 'Comprobando sesión…' : 'Entrar al panel'}
                </button>
              </form>
              <div className="login-register">
                <p>¿Tu establecimiento aún no está registrado?</p>
                <Link className="button button-secondary" to="/registro">
                  Registrar establecimiento
                </Link>
              </div>
            </>
          )}
        </div>

        <aside className="login-public" aria-label="Información de acceso">
          {tipoAcceso === 'cliente' ? (
            <>
              <strong>¿Qué obtienes con tu cuenta de cliente?</strong>
              <p>
                Guarda tus mascotas, agenda en un clic con tus datos precargados y consulta en tiempo real cuando la veterinaria o estética confirme tu cita.
              </p>
              <Link to="/directorio">
                Ver clínicas disponibles <span aria-hidden="true">→</span>
              </Link>
            </>
          ) : (
            <>
              <strong>¿Buscas atención para tu mascota?</strong>
              <p>
                Cambia a la pestaña <em>Dueño de mascota</em> arriba para crear tu cuenta de cliente o explora directamente el directorio.
              </p>
              <Link to="/directorio">
                Explorar directorio <span aria-hidden="true">→</span>
              </Link>
            </>
          )}
        </aside>
      </div>
    </section>
  );
}
