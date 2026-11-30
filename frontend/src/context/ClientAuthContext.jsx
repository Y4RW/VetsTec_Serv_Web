import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { clientAuthApi } from '../lib/clientAuthApi';

const ClientAuthContext = createContext(null);
const AVISO_CLIENTE = 'vetstec:cambio-sesion-cliente';

function avisarPestanas() {
  try {
    localStorage.setItem(AVISO_CLIENTE, `${Date.now()}-${Math.random()}`);
  } catch {
    // Ignorar si el almacenamiento está restringido
  }
}

const estadoAnonimo = { estadoCliente: 'anonimo', cliente: null, errorCliente: '' };

export function ClientAuthProvider({ children }) {
  const [acceso, setAcceso] = useState({
    ...estadoAnonimo,
    estadoCliente: 'cargando',
  });
  const revision = useRef(0);

  const comprobarSesionCliente = useCallback(async () => {
    const actual = ++revision.current;
    try {
      const res = await clientAuthApi('sesion');
      if (actual === revision.current) {
        setAcceso({
          estadoCliente: 'autenticado',
          cliente: res.usuario,
          errorCliente: '',
        });
      }
    } catch (err) {
      if (actual !== revision.current) return;
      setAcceso(
        err.status === 401
          ? estadoAnonimo
          : { estadoCliente: 'anonimo', cliente: null, errorCliente: err.message }
      );
    }
  }, []);

  useEffect(() => {
    comprobarSesionCliente();
    const entrePestanas = (e) => {
      if (e.key === AVISO_CLIENTE) comprobarSesionCliente();
    };
    window.addEventListener('storage', entrePestanas);
    return () => {
      revision.current += 1;
      window.removeEventListener('storage', entrePestanas);
    };
  }, [comprobarSesionCliente]);

  async function iniciarSesionCliente(correo, password) {
    revision.current += 1;
    const data = await clientAuthApi('login', {
      method: 'POST',
      datos: { correo, password },
    });
    revision.current += 1;
    setAcceso({
      estadoCliente: 'autenticado',
      cliente: data.usuario,
      errorCliente: '',
    });
    avisarPestanas();
    return data.usuario;
  }

  async function registrarCliente(payload) {
    revision.current += 1;
    const data = await clientAuthApi('registro', {
      method: 'POST',
      datos: payload,
    });
    revision.current += 1;
    setAcceso({
      estadoCliente: 'autenticado',
      cliente: data.usuario,
      errorCliente: '',
    });
    avisarPestanas();
    return data;
  }

  async function actualizarPerfilCliente(datos) {
    const data = await clientAuthApi('perfil', {
      method: 'PATCH',
      datos,
    });
    setAcceso((prev) => ({
      ...prev,
      cliente: data.usuario,
    }));
    avisarPestanas();
    return data.usuario;
  }

  async function cerrarSesionCliente() {
    revision.current += 1;
    await clientAuthApi('logout', { method: 'POST', datos: {} });
    revision.current += 1;
    setAcceso(estadoAnonimo);
    avisarPestanas();
  }

  return (
    <ClientAuthContext.Provider
      value={{
        ...acceso,
        comprobarSesionCliente,
        iniciarSesionCliente,
        registrarCliente,
        actualizarPerfilCliente,
        cerrarSesionCliente,
      }}
    >
      {children}
    </ClientAuthContext.Provider>
  );
}

export function useClientAuth() {
  const ctx = useContext(ClientAuthContext);
  if (!ctx) {
    throw new Error('useClientAuth requiere ClientAuthProvider.');
  }
  return ctx;
}
