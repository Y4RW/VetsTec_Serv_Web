require('dotenv').config();
const { Pool } = require('pg');
const registrarAutenticacionCliente = require('../../routes/autenticacionCliente');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

async function migrateClientes() {
  const client = await pool.connect();
  try {
    console.log('\n🐾 Preparando tablas de autenticación y mascotas para clientes...\n');
    const dummyApp = { use() {}, get() {}, post() {}, patch() {}, delete() {} };
    const { SQL_ESQUEMA_CLIENTES } = registrarAutenticacionCliente(dummyApp, {
      pool,
      bcrypt: { hash: async () => '' },
      crypto: require('crypto'),
      allowedOrigins: [],
    });
    await client.query('BEGIN');
    await client.query(SQL_ESQUEMA_CLIENTES);
    await client.query('COMMIT');
    console.log('✅ Tablas usuarios_cliente, sesiones_cliente y mascotas_cliente listas.\n');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('❌ Error migrando tablas de clientes:', err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

migrateClientes();
