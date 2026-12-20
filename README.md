# Login + Envíos: laboratorio de pruebas de carga

Proyecto web ligero con **Node.js + Express + PostgreSQL (Supabase)** para practicar pruebas de carga sobre un flujo realista:

1. `POST /api/auth/login` con bcrypt y emisión de JWT.
2. `POST /api/submissions` protegido con JWT, con validación estricta, sanitización e inserción en PostgreSQL.
3. `GET /api/submissions` paginado y aislado por usuario.
4. `DELETE /api/submissions/test-cleanup` opcional para limpiar los datos generados por las pruebas.

Incluye un frontend mínimo en HTML/CSS/JS (login, registro, formulario y tabla de últimos envíos), logs de servidor con código HTTP y duración en milisegundos, script de `seed`, pruebas automatizadas y un script listo para **k6**.

---

## Estructura

```text
login-load-form/
├─ public/
│  ├─ index.html          # Login, formulario y tabla
│  ├─ styles.css
│  └─ app.js
├─ sql/
│  └─ schema.sql          # Tablas lltf_users y lltf_submissions + índices
├─ src/
│  ├─ app.js              # Express: helmet, JSON, estáticos, rutas, errores
│  ├─ server.js           # Arranque, ping a PostgreSQL y cierre ordenado
│  ├─ config.js           # Lectura y validación de variables de entorno
│  ├─ db.js               # Pool de pg configurable
│  ├─ seed.js             # Lógica de seed reutilizable
│  ├─ middleware/
│  │  ├─ auth.js          # verifyToken (JWT HS256)
│  │  ├─ error-handler.js
│  │  └─ request-logger.js
│  ├─ routes/
│  │  ├─ auth.js          # /api/auth/register y /login
│  │  └─ submissions.js   # /api/submissions y /test-cleanup
│  └─ utils/
│     ├─ http-error.js
│     ├─ sanitize.js
│     └─ validation.js
├─ tests/                 # node:test + PGlite (PostgreSQL en WASM)
├─ k6/
│  └─ load-test.js        # Flujo login + envío (+ listado y limpieza opcionales)
├─ seed.js                # CLI: npm run seed
├─ .env.example
└─ package.json
```

---

## Requisitos

- **Node.js 20 o superior** (probado con Node 24).
- Una base **PostgreSQL 13+** o un proyecto de **Supabase**.
- Opcional: **k6** o **Apache JMeter** para las pruebas de carga.

> La autenticación es propia de la aplicación (tabla `lltf_users` + bcrypt + JWT). No se usa Supabase Auth.

---

## 1. Base de datos en Supabase

1. Crea un proyecto en [Supabase](https://supabase.com/).
2. Abre **SQL Editor**, pega el contenido de [`sql/schema.sql`](sql/schema.sql) y ejecútalo.
   - Crea `lltf_users` (`id`, `email`, `password_hash`, `role`, `created_at`).
   - Crea `lltf_submissions` (`id` UUID, `user_id` FK, `full_name`, `category`, `amount`, `notes`, `status`, `created_at`).
   - Añade restricciones `CHECK` e índices para el listado por usuario.
   - `gen_random_uuid()` es nativo en PostgreSQL 13+; además la aplicación genera el UUID antes de insertar.
   - **Todas las tablas, restricciones e índices usan el prefijo `lltf_`** (`lltf_users`, `lltf_submissions`, `lltf_users_email_unique`, `lltf_submissions_user_created_at_idx`, etc.). El script no lee, modifica ni borra tablas `users` o `submissions` de otros proyectos y puede ejecutarse en una base compartida.
   - El prefijo `lltf_` está fijado en `sql/schema.sql` y en las consultas de `src/` y `src/seed.js`; no requiere ninguna variable de entorno adicional.
3. Obtén la cadena de conexión en **Project Settings > Database > Connection string**:
   - **Session pooler** (puerto `5432` del host del pooler): buena opción para un servidor Node persistente.
   - **Transaction pooler** (puerto `6543`): pensada para conexiones de corta vida; también funciona con `pg` porque esta app no usa *prepared statements* con nombre.
   - Si usas conexión directa, ten en cuenta que Supabase puede requerir IPv6 o el add-on IPv4.
4. Sustituye la contraseña en `DATABASE_URL`. Si contiene caracteres especiales (`@`, `#`, `%`, etc.), codifícalos como URL (`%40`, `%23`, `%25`).

### Notas sobre TLS (`PG_SSL`)

| Valor | Comportamiento |
|---|---|
| `no-verify` | Cifra la conexión pero no valida el certificado. Es el valor de `.env.example` para Supabase. |
| `verify` | Valida el certificado contra las CAs del sistema. Puedes aportar la CA de Supabase con `NODE_EXTRA_CA_CERTS=/ruta/a/prod-ca-2021.crt`. |
| `disable` | Sin TLS (útil solo con PostgreSQL local). |
| `auto` | No fuerza SSL: respeta el `sslmode` incluido en `DATABASE_URL`. Con `pg` 8, `sslmode=require` equivale a verificar estrictamente el certificado. |

Cuando `PG_SSL` es `disable`, `no-verify` o `verify`, la aplicación elimina `sslmode` y `uselibpqcompat` de la URL para que ese ajuste tenga prioridad. `PG_SSL=no-verify` evita el error habitual de certificado no confiable con el pooler de Supabase; para producción se recomienda `verify` con la CA correspondiente.

---

## 2. Variables de entorno (`.env`)

Copia el ejemplo y completa los valores:

```powershell
Copy-Item .env.example .env
# Genera un secreto JWT fuerte y pégalo en JWT_SECRET
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

También puedes usar `cp .env.example .env` en Bash/WSL.

| Variable | Por defecto | Descripción |
|---|---|---|
| `NODE_ENV` | `development` | `production` activa CSP con `upgrade-insecure-requests` y caché de estáticos. |
| `PORT` | `3000` | Puerto HTTP (1–65535). |
| `DATABASE_URL` | — | **Obligatoria.** Cadena PostgreSQL/Supabase. |
| `PG_SSL` | `auto` | `auto`, `disable`, `no-verify` o `verify`. En `.env.example`: `no-verify`. |
| `PG_POOL_MAX` | `10` | Conexiones máximas del pool (1–100). Cada proceso Node tiene su propio pool. |
| `PG_IDLE_TIMEOUT_MS` | `30000` | Tiempo antes de cerrar una conexión inactiva. |
| `PG_CONNECTION_TIMEOUT_MS` | `5000` | Timeout para obtener una conexión del pool. |
| `JWT_SECRET` | — | **Obligatorio**, mínimo 32 caracteres. El servidor no arranca si falta. |
| `JWT_EXPIRES_IN` | `1h` | Segundos (`3600`) o formato `15m`, `1h`, `7d`. |
| `BCRYPT_ROUNDS` | `10` | Coste de bcrypt (10–15). Afecta directamente la latencia del login. |
| `ENABLE_TEST_CLEANUP` | `false` | Si es `true`, habilita `DELETE /api/submissions/test-cleanup`. |
| `SEED_USERS` | `10` | Cantidad de usuarios `loadtest1..N` que crea `npm run seed` (1–1000). |
| `SEED_PASSWORD` | `LoadTest123!` | Contraseña común de los usuarios del seed. |
| `SEED_EMAIL_PREFIX` | `loadtest` | Prefijo de los emails del seed. |
| `SEED_EMAIL_DOMAIN` | `example.com` | Dominio de los emails del seed. |

No subas `.env` al repositorio (está en `.gitignore`).

---

## 3. Instalación, seed y arranque

```bash
npm install
npm run seed
npm start
```

- `npm run seed` crea o actualiza (upsert) los usuarios `loadtest1@example.com` ... `loadtestN@example.com` con `SEED_PASSWORD` y rol `user`. Es **idempotente**: puedes ejecutarlo varias veces antes de cada prueba y los IDs se mantienen.
- `npm run dev` usa `node --watch` para desarrollo.
- Abre `http://localhost:3000` e inicia sesión con `loadtest1@example.com` / `LoadTest123!` (o crea una cuenta desde la pestaña **Crear cuenta**).
- Al arrancar, el servidor ejecuta `SELECT 1` contra PostgreSQL; si la conexión falla, termina con un mensaje claro.

Para habilitar la limpieza de datos de prueba:

```env
ENABLE_TEST_CLEANUP=true
```

> Úsala solo en entornos de prueba. El endpoint borra **todos** los envíos del usuario autenticado; no lo actives en producción ni con cuentas reales. En producción déjalo en `false`.

---

## 4. API

Base: `http://localhost:3000/api`

Formato de errores:

```json
{
  "error": "Datos inválidos.",
  "code": "VALIDATION_ERROR",
  "details": [
    { "field": "amount", "message": "amount debe estar entre 0.01 y 999999999.99." }
  ]
}
```

### Resumen de rutas

| Método | Ruta | Auth | Descripción |
|---|---|---|---|
| `GET` | `/api/health` | No | Estado del servidor, de la base y prefijo de tablas (`schema_prefix: "lltf_"`); `200` / `503`. |
| `POST` | `/api/auth/register` | No | Registro de usuario; devuelve JWT y usuario (`201`). |
| `POST` | `/api/auth/login` | No | Login con bcrypt; devuelve JWT y usuario (`200`). |
| `POST` | `/api/submissions` | Bearer JWT | Crea un envío (`201 Created`). |
| `GET` | `/api/submissions?page=1&limit=20` | Bearer JWT | Lista paginada de los envíos del usuario. |
| `DELETE` | `/api/submissions/test-cleanup` | Bearer JWT | Borra los envíos del usuario si `ENABLE_TEST_CLEANUP=true` (`200`); si no, `403 CLEANUP_DISABLED`. |

Cabecera de autenticación:

```http
Authorization: Bearer <jwt>
```

### Autenticación

**`POST /api/auth/register`**

```json
{ "email": "persona@example.com", "password": "Password1" }
```

- Email válido, máximo 254 caracteres; se normaliza a minúsculas.
- Contraseña: mínimo 8 caracteres, máximo 72 bytes (límite de bcrypt), al menos una letra y un número, sin caracteres de control.
- Respuesta `201`:

```json
{
  "token": "<jwt>",
  "user": { "id": 1, "email": "persona@example.com", "role": "user", "created_at": "2026-12-19T18:30:00.000Z" }
}
```

- `400 VALIDATION_ERROR` si los datos no cumplen; `409 EMAIL_TAKEN` si el email ya existe.

**`POST /api/auth/login`**

```json
{ "email": "loadtest1@example.com", "password": "LoadTest123!" }
```

- `200` con `{ token, user }`.
- `401 INVALID_CREDENTIALS` con mensaje genérico tanto si el email no existe como si la contraseña falla (se compara contra un hash señuelo para reducir diferencias de tiempo).
- El JWT es HS256, incluye `sub` (ID de usuario), `email`, `role`, `iss`, `aud`, `iat` y `exp`.

### Envíos

**`POST /api/submissions`** (JWT requerido)

| Campo | Tipo | Reglas |
|---|---|---|
| `full_name` | string | Obligatorio. 2–120 caracteres. Letras Unicode, espacios, punto, apóstrofo y guion. Se colapsan espacios y se rechazan dígitos, emojis o etiquetas HTML. |
| `category` | string | Obligatorio. Uno de: `general`, `finance`, `support`, `sales`, `other` (se normaliza a minúsculas). |
| `amount` | number | Obligatorio. Número JSON (no string), entre `0.01` y `999999999.99`, con hasta 2 decimales. |
| `notes` | string \| null | Opcional. Máximo 1000 caracteres. Se permiten saltos de línea; si queda vacío se guarda `null`. |

Sanitización: se normaliza Unicode, se eliminan caracteres de control y se escapan `&`, `<`, `>`, `"` antes de guardar (`&amp;`, `&lt;`, `&gt;`, `&quot;`). El frontend decodifica esas entidades y muestra todo con `textContent`, nunca con `innerHTML`.

Respuesta `201 Created`:

```json
{
  "id": "0f8d2c1e-6a5b-4f0e-9d0e-2b7c1a9f3e11",
  "status": "pending",
  "created_at": "2026-12-19T18:31:02.123Z"
}
```

**`GET /api/submissions?page=1&limit=20`** (JWT requerido)

- `page`: entero 1–1 000 000 (por defecto `1`).
- `limit`: entero 1–100 (por defecto `20`).
- Solo devuelve los envíos del usuario del token, ordenados por `created_at DESC, id DESC`.

```json
{
  "data": [
    {
      "id": "0f8d2c1e-6a5b-4f0e-9d0e-2b7c1a9f3e11",
      "full_name": "Ana María López",
      "category": "finance",
      "amount": "1250.50",
      "notes": "Prueba manual",
      "status": "pending",
      "created_at": "2026-12-19T18:31:02.123Z"
    }
  ],
  "pagination": {
    "page": 1,
    "limit": 20,
    "total": 1,
    "total_pages": 1,
    "has_next": false,
    "has_prev": false
  }
}
```

`amount` se devuelve como string decimal con 2 posiciones para no perder precisión.

**`DELETE /api/submissions/test-cleanup`** (JWT requerido + `ENABLE_TEST_CLEANUP=true`)

```json
{ "deleted": 25 }
```

Borra todos los envíos del usuario autenticado, no los de otros usuarios. Si la variable no está activa responde `403 CLEANUP_DISABLED`.

### Flujo manual con curl

```bash
# 1. Login (o usa /api/auth/register)
TOKEN=$(curl -s -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"loadtest1@example.com","password":"LoadTest123!"}' | jq -r .token)

# 2. Crear envío
curl -s -X POST http://localhost:3000/api/submissions \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"full_name":"Ana María López","category":"finance","amount":1250.5,"notes":"Prueba manual"}'

# 3. Listar
curl -s "http://localhost:3000/api/submissions?page=1&limit=20" \
  -H "Authorization: Bearer $TOKEN"

# 4. Limpiar (requiere ENABLE_TEST_CLEANUP=true)
curl -s -X DELETE http://localhost:3000/api/submissions/test-cleanup \
  -H "Authorization: Bearer $TOKEN"
```

En PowerShell (sin `jq`):

```powershell
$login = Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/auth/login `
  -ContentType 'application/json' `
  -Body (@{ email = 'loadtest1@example.com'; password = 'LoadTest123!' } | ConvertTo-Json)
$headers = @{ Authorization = "Bearer $($login.token)" }

Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/submissions -Headers $headers `
  -ContentType 'application/json' `
  -Body (@{ full_name = 'Ana María López'; category = 'finance'; amount = 1250.5; notes = 'Prueba manual' } | ConvertTo-Json)

Invoke-RestMethod -Uri 'http://localhost:3000/api/submissions?page=1&limit=20' -Headers $headers
```

### Observabilidad

Cada petición que termina genera una línea en consola con timestamp ISO, método, ruta, código HTTP, duración en milisegundos y, si hay JWT válido, el ID de usuario:

```text
2026-12-19T18:31:02.125Z POST /api/auth/login 200 84.37ms
2026-12-19T18:31:02.149Z POST /api/submissions 201 11.82ms user=1
2026-12-19T18:31:02.163Z GET /api/submissions?page=1&limit=20 200 3.41ms user=1
```

Los errores 5xx se registran además en `stderr` con stack trace. No se registran cuerpos de petición, contraseñas ni tokens.

---

## 5. Pruebas de carga con k6

### Preparación

1. Instala k6: `winget install k6.k6` (Windows), `choco install k6`, o descarga el binario desde [k6.io](https://k6.io/docs/get-started/installation/).
2. Deja `ENABLE_TEST_CLEANUP=true` en `.env` solo si vas a usar `CLEANUP=true`.
3. Ejecuta `npm run seed` con `SEED_USERS` mayor o igual que `USER_COUNT` (por defecto ambos son 10).
4. Arranca el servidor con `npm start`.

### Ejecución

```bash
# Prueba base: 10 VUs, 10s de subida, 30s sostenidos, 5s de bajada
k6 run k6/load-test.js

# Más carga
k6 run -e VUS=50 -e DURATION=1m -e RAMP_UP=15s k6/load-test.js

# Login una vez por VU y luego solo envíos (mide la inserción sin el coste de bcrypt)
k6 run -e VUS=100 -e DURATION=2m -e LOGIN_EACH_ITERATION=false -e THINK_TIME=0.2 k6/load-test.js

# Incluir también GET /api/submissions en cada iteración
k6 run -e VUS=25 -e LIST_SUBMISSIONS=true k6/load-test.js

# Limpiar los envíos de los usuarios seed al terminar (requiere ENABLE_TEST_CLEANUP=true)
k6 run -e CLEANUP=true k6/load-test.js
```

### Flujo y variables del script

Por defecto cada iteración hace:

1. `POST /api/auth/login` con `loadtest{1..USER_COUNT}@example.com` (el VU se asigna por módulo).
2. `POST /api/submissions` con el token recibido.
3. Opcionalmente `GET /api/submissions?page=1&limit=20`.
4. `sleep(THINK_TIME)`.

| Variable k6 | Por defecto | Uso |
|---|---|---|
| `BASE_URL` | `http://localhost:3000` | URL del servidor. |
| `VUS` | `10` | Usuarios virtuales máximos. |
| `RAMP_UP` / `DURATION` / `RAMP_DOWN` | `10s` / `30s` / `5s` | Etapas del escenario `ramping-vus`. |
| `USER_COUNT` | `10` | Cantidad de usuarios seed a rotar. |
| `EMAIL_PREFIX` / `EMAIL_DOMAIN` | `loadtest` / `example.com` | Deben coincidir con `SEED_EMAIL_PREFIX` y `SEED_EMAIL_DOMAIN`. |
| `PASSWORD` | `LoadTest123!` | Debe coincidir con `SEED_PASSWORD`. |
| `LOGIN_EACH_ITERATION` | `true` | `true`: login en cada iteración (flujo completo). `false`: reutiliza el token por VU. |
| `LIST_SUBMISSIONS` | `false` | Añade un `GET` paginado por iteración. |
| `CLEANUP` | `false` | En `teardown`, inicia sesión con cada usuario seed y llama a `DELETE /api/submissions/test-cleanup`. |
| `THINK_TIME` | `0` | Segundos de pausa entre iteraciones. |

Umbrales por defecto: `http_req_failed < 1%`, `checks > 99%`, `submission_duration p(95) < 1000 ms` y, si hay login por iteración, `login_duration p(95) < 2000 ms`. Ajústalos a tu entorno.

`full_name` se genera con letras (`Carga Usuario A`, `Carga Usuario B`, ...) porque la validación no admite dígitos en ese campo. `notes` lleva el marcador `k6-load-test vu=... iter=...`.

### Lectura de resultados

- `login_duration` suele ser la métrica dominante: bcrypt con 10 rondas consume CPU. El pool de hilos de libuv tiene 4 hilos por defecto; puedes probar `UV_THREADPOOL_SIZE=8` antes de arrancar Node.
- `submission_duration` refleja sobre todo la latencia de PostgreSQL/Supabase y el tamaño de `PG_POOL_MAX`.
- Si aumentas VUs, revisa el límite de conexiones del pooler de Supabase y la CPU del servidor. Cada instancia de Node abre su propio pool.
- Los logs del servidor muestran cada login y cada inserción con su tiempo real, lo que ayuda a correlacionar con las métricas de k6.

---

## 6. Pruebas de carga con Apache JMeter

No hace falta generar un `.jmx` para empezar; estos son los elementos y rutas que debes configurar:

### Estructura recomendada

```text
Test Plan
├─ CSV Data Set Config (opcional): emails loadtest1..N@example.com
├─ Thread Group (usuarios, ramp-up, duración o loop count)
│  ├─ HTTP Request: POST /api/auth/login
│  │  ├─ HTTP Header Manager: Content-Type: application/json
│  │  ├─ JSON Extractor: token = $.token
│  │  └─ Response Assertion: HTTP 200
│  ├─ HTTP Request: POST /api/submissions
│  │  ├─ HTTP Header Manager: Content-Type: application/json
│  │  │                       Authorization: Bearer ${token}
│  │  ├─ JSON Assertion: $.id existe
│  │  └─ Response Assertion: HTTP 201
│  ├─ HTTP Request (opcional): GET /api/submissions?page=1&limit=20
│  │  └─ HTTP Header Manager: Authorization: Bearer ${token}
│  └─ Timers: Constant Timer (p. ej. 200 ms) si quieres pensar entre iteraciones
└─ Listeners: Summary Report, Aggregate Report, Response Time Graph
```

### Pasos clave

1. **Login** (`POST /api/auth/login`):
   - Server Name: `localhost`, Port: `3000`, Path: `/api/auth/login`.
   - Body Data (JSON):

     ```json
     {"email":"loadtest1@example.com","password":"LoadTest123!"}
     ```

   - Para repartir usuarios, usa un CSV con una columna `email` (`loadtest1@example.com` ... `loadtestN@example.com`) y referéncialo como `${email}`. También puedes usar `loadtest${__VU}@example.com` si siembras al menos tantos usuarios como VUs y controlas el conteo de hilos.
   - Añade un **JSON Extractor** con *Names of created variables* `token`, *JSON Path Expressions* `$.token`, *Match No.* `1`.

2. **Crear envío** (`POST /api/submissions`):
   - Body Data:

     ```json
     {
       "full_name": "Carga Jmeter",
       "category": "general",
       "amount": ${__Random(1,100000)}.50,
       "notes": "jmeter vu=${__VU} iter=${__ITER}"
     }
     ```

   - `full_name` debe cumplir la regla de solo letras/espacios/punto/apóstrofo/guion (sin dígitos). `amount` debe ser numérico y sin comillas. `category` debe ser una de las cinco permitidas.
   - Cabeceras: `Content-Type: application/json` y `Authorization: Bearer ${token}`.
   - Assertion de respuesta: código `201`; JSON Assertion sobre `$.id`.

3. **Listar** (opcional): `GET /api/submissions?page=1&limit=20` con `Authorization: Bearer ${token}`. Puedes añadir un JSON Assertion sobre `$.pagination.total`.

4. **Ejecución sin interfaz gráfica**:

   ```bash
   jmeter -n -t plan.jmx -l resultados.jtl -e -o reporte/
   ```

   Genera el dashboard HTML en `reporte/` y revisa `Summary Report` / `Aggregate Report` para percentiles (p90, p95, p99), throughput y errores.

5. **Limpieza**: usa `CLEANUP=true` con k6 o un `tearDown Thread Group` que repita el login de cada usuario del CSV y llame a `DELETE /api/submissions/test-cleanup` con su `Authorization`. Recuerda que el endpoint solo está activo con `ENABLE_TEST_CLEANUP=true` y borra únicamente los envíos del usuario autenticado.

Rutas para tus samplers: `POST /api/auth/login`, `POST /api/submissions`, `GET /api/submissions?page=1&limit=20`, `DELETE /api/submissions/test-cleanup`, `GET /api/health`.

---

## 7. Pruebas automatizadas

```bash
npm test
```

- Usan `node:test` y [`@electric-sql/pglite`](https://github.com/electric-sql/pglite) (PostgreSQL compilado a WASM) como dependencia de desarrollo: se ejecuta el esquema real y los mismos SQL de la aplicación, sin necesidad de Supabase ni Docker.
- `tests/unit.test.js`: sanitización, validación de email/contraseña, submissions, paginación, configuración, TLS y reglas de `amount`.
- `tests/api.test.js`: flujo HTTP completo (helmet, registro, login, JWT inválido/expirado, validación, XSS, paginación, aislamiento por usuario, cleanup habilitado/deshabilitado, errores de JSON/tamaño, seed idempotente).
- `tests/helpers.js` solo contiene utilidades de prueba.

---

## 8. Seguridad y notas para producción

Incluido en el proyecto:

- `helmet` con CSP (`default-src 'self'`, sin scripts inline), `nosniff`, `X-Frame-Options`, `Referrer-Policy` y HSTS.
- Límite de cuerpo JSON de 16 KB y respuestas de error sin filtrar stack traces.
- Contraseñas con bcrypt (10–15 rondas), hash señuelo en login para emails inexistentes.
- JWT HS256 con `issuer`, `audience`, `algorithms` fijado y expiración; secreto obligatorio de 32+ caracteres.
- Consultas SQL parametrizadas, validación estricta de tipos/rangos/longitudes y allowlist de categorías.
- Sanitización de texto y renderizado del frontend con `textContent`.
- Logs sin tokens, contraseñas ni cuerpos.

Decisiones deliberadas y recomendaciones si lo llevas a producción:

- El frontend guarda el JWT en `localStorage` por simplicidad didáctica. En producción es preferible una cookie `HttpOnly`, `Secure` y `SameSite` con protección CSRF.
- No hay rate limiting en `/api/auth/*`. Añádelo (por IP y por cuenta) antes de exponer el registro o el login a Internet; ten en cuenta que un limitador agresivo también altera las pruebas de carga.
- Desactiva el registro abierto o añade verificación de email/CAPTCHA si el servicio es público.
- Mantén `ENABLE_TEST_CLEANUP=false` en producción.
- Usa HTTPS detrás de un proxy inverso, un gestor de secretos para `JWT_SECRET`/`DATABASE_URL`, y un rol de base de datos con privilegios mínimos.
- Si expones las tablas mediante la API REST/Auto-generated de Supabase, activa Row Level Security (RLS). Las conexiones PostgreSQL directas de esta app no aplican RLS si usan el rol propietario.
- Ajusta `PG_POOL_MAX` al límite de conexiones de tu plan de Supabase. Para despliegues con múltiples instancias, considera el pooler en modo transacción.
