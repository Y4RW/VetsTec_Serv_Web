import { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useClientAuth } from '../context/ClientAuthContext';

const navItems = [
  { to: '/', label: 'Inicio', end: true },
  { to: '/directorio', label: 'Directorio' },
  { to: '/contacto', label: 'Contacto' },
];

export default function PublicLayout() {
  const [menuOpen, setMenuOpen] = useState(false);
  const { estado } = useAuth();
  const { estadoCliente } = useClientAuth();

  const enlacesSesion = [];
  if (estadoCliente === 'autenticado') {
    enlacesSesion.push({ to: '/mi-cuenta', label: '🐾 Mi cuenta' });
  }
  if (estado === 'autenticado') {
    enlacesSesion.push({ to: '/panel', label: 'Mi panel' });
  }
  if (enlacesSesion.length === 0) {
    enlacesSesion.push({ to: '/acceso', label: 'Iniciar sesión' });
  }
  const enlaces = [...navItems, ...enlacesSesion];

  const closeMenu = () => setMenuOpen(false);

  function handleHeaderKeyDown(e) {
    if (e.key === 'Escape' && menuOpen) {
      setMenuOpen(false);
    }
  }

  return (
    <div className="site-shell" onKeyDown={handleHeaderKeyDown}>
      <a className="skip-link" href="#contenido-principal">
        Saltar al contenido principal
      </a>

      <header className="public-header">
        <div className="container header-inner">
          <NavLink className="brand" to="/" onClick={closeMenu} aria-label="VetStec, ir al inicio">
            <img className="brand-logo" src="/Logo_VetStec.png" alt="VetStec" width="100" height="100" />
          </NavLink>

          <button
            className="menu-toggle"
            type="button"
            aria-expanded={menuOpen}
            aria-controls="public-navigation"
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span className="sr-only">Abrir o cerrar menú</span>
            <span aria-hidden="true">☰</span>
          </button>

          <nav
            id="public-navigation"
            className={`public-nav ${menuOpen ? 'is-open' : ''}`}
            aria-label="Navegación principal"
          >
            {enlaces.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={closeMenu}
                className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
        </div>
      </header>

    <main id="contenido-principal" tabIndex="-1">
        <Outlet />
      </main>

      <footer className="public-footer">
        <div className="container footer-inner">
          <div>
            <strong>VetStec</strong>
            <p>Tecnología para una atención veterinaria y estética mejor organizada.</p>
          </div>
          <p className="footer-copy">© {new Date().getFullYear()} VetStec</p>
        </div>
      </footer>
    </div>
  );
}
