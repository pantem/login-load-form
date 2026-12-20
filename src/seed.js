const bcrypt = require('bcrypt');
const { validateRegistration } = require('./utils/validation');

const UPSERT_USER_SQL = `
  INSERT INTO lltf_users (email, password_hash, role)
  VALUES ($1, $2, 'user')
  ON CONFLICT (email) DO UPDATE
    SET password_hash = EXCLUDED.password_hash,
        role = 'user'
  RETURNING id, email
`;

async function seedUsers(pool, config, { log = console.log } = {}) {
  const { users: count, password, emailPrefix, emailDomain } = config.seed;

  const sampleEmail = `${emailPrefix}1@${emailDomain}`;
  const { errors } = validateRegistration({ email: sampleEmail, password });
  if (errors.length > 0) {
    throw new Error(`Configuración de seed inválida: ${errors.map((item) => item.message).join(' ')}`);
  }

  const passwordHash = await bcrypt.hash(password, config.bcryptRounds);
  const created = [];

  try {
    for (let index = 1; index <= count; index += 1) {
      const email = `${emailPrefix}${index}@${emailDomain}`;
      const result = await pool.query(UPSERT_USER_SQL, [email, passwordHash]);
      created.push({ id: Number(result.rows[0].id), email: result.rows[0].email });
    }
  } catch (error) {
    if (error && error.code === '42P01') {
      throw new Error('Faltan las tablas lltf_users/lltf_submissions. Ejecuta primero sql/schema.sql en la base de datos (Supabase > SQL Editor).');
    }
    throw error;
  }

  log(`Seed completado: ${created.length} usuario(s) de prueba listos (bcrypt rounds=${config.bcryptRounds}).`);
  log(`Primer usuario: ${created[0].email} (id=${created[0].id})`);
  log(`Último usuario: ${created[created.length - 1].email} (id=${created[created.length - 1].id})`);
  log(`Contraseña común definida por SEED_PASSWORD (${password.length} caracteres).`);

  return created;
}

module.exports = { seedUsers, UPSERT_USER_SQL };
