# Huchas · Niveles por área

Gestión de huchas: cada **área** es un bote donde entra y sale dinero, y el
panel te dice de un vistazo **cuánto queda en cada una** y si estás en positivo
o en negativo. Todo se levanta con Docker Compose: **Flask + Gunicorn** para la
app y **PostgreSQL 16** para los datos.

Conceptos:

- **Área / hucha** — el bote: ahorro, un cliente, el coche, metales…
- **Movimiento** — un apunte sobre una hucha, de tipo **ingreso** (entra) o
  **gasto** (sale). El importe se guarda siempre positivo; el signo lo pone el
  tipo, así los totales nunca son ambiguos.
- **Saldo / nivel** — ingresos menos gastos de esa hucha. Puede ser negativo.

---

## Arranque

```bash
cd ingresos-areas
docker compose up -d --build
```

Abre **http://localhost:8095**

Para detenerla:

```bash
docker compose down          # conserva los datos
docker compose down -v       # borra también la base de datos
```

---

## Arquitectura

```
┌──────────────────┐        ┌──────────────────┐
│  ingresos-web    │        │   ingresos-db    │
│  Flask+Gunicorn  │───────▶│  PostgreSQL 16   │
│  :8000 → :8095   │        │  (red interna)   │
└──────────────────┘        └──────────────────┘
         │                           │
   red ingresos-net           vol. ingresos-pgdata
```

- La base de datos **no publica puertos al host**: solo es accesible desde la
  red interna de Compose.
- `web` espera a que `db` pase su *healthcheck* antes de arrancar, y además
  reintenta la conexión durante el arranque (`wait_for_db`).
- Los datos viven en el volumen `ingresos-pgdata` y sobreviven a
  `docker compose down`.
- El contenedor de la app corre con un usuario sin privilegios (`appuser`).

```
ingresos-areas/
├── docker-compose.yml
├── .env.example
└── backend/
    ├── Dockerfile
    ├── requirements.txt
    ├── wsgi.py
    ├── app/
    │   ├── __init__.py      # factoría Flask + manejadores de error
    │   ├── config.py        # configuración por variables de entorno
    │   ├── db.py            # engine, sesión y espera a PostgreSQL
    │   ├── models.py        # Area, Income
    │   └── routes.py        # API REST + vista web
    ├── static/{css,js}
    └── templates/index.html
```

---

## Uso

1. **Crea un área** (`Áreas → Nueva área`): nombre, icono, color y, si quieres,
   un objetivo para la hucha.
2. **Registra movimientos**: los botones `Ingreso` y `Gasto` de la barra
   superior, o los de la propia tarjeta del área (que ya te la dejan
   preseleccionada). Dentro del formulario puedes cambiar de tipo con el
   selector Ingreso/Gasto; te muestra el saldo actual del área elegida.
3. La vista **Niveles** se recalcula sola.

### Cómo leer los niveles

- **Saldo global** arriba: verde si estás en positivo, rojo si estás en
  negativo, con el desglose de entradas y salidas.
- **Cada hucha** es un bote. El líquido sube desde abajo con el color del área:
  cuanto más lleno, más saldo.
- **En negativo**, el bote se dibuja al revés: un bloque rayado rojo que cuelga
  desde arriba. Así una deuda grande nunca parece una hucha llena.
- Si el área tiene **objetivo**, el nivel es el porcentaje alcanzado y se
  muestra el `%`. Si no, todas las huchas se escalan contra la más llena para
  poder compararlas entre sí.

Atajos: `i` abre un ingreso, `g` abre un gasto, `Esc` cierra cualquier ventana.
El tema claro/oscuro se guarda en el navegador.

En la vista **Movimientos** puedes filtrar por concepto, área, tipo (solo
ingresos / solo gastos) y rango de fechas; el botón `Exportar` descarga en CSV
exactamente lo que tengas filtrado, con los importes ya firmados.

---

## Configuración

Copia `.env.example` a `.env` y ajusta lo que necesites:

```bash
cp .env.example .env
```

| Variable | Por defecto | Descripción |
|---|---|---|
| `APP_PORT` | `8095` | Puerto publicado en el host |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | `ingresos` | Credenciales de la BD |
| `SECRET_KEY` | `change-me-in-production` | Clave de sesión de Flask |
| `CURRENCY` | `EUR` | Moneda (`USD`, `GBP`, `MXN`…) |
| `CURRENCY_LOCALE` | `es-ES` | Formato de número y fecha |
| `LOG_LEVEL` | `INFO` | Nivel de log de la app |

> Si cambias `APP_PORT` con los contenedores en marcha, aplica el cambio con
> `docker compose up -d`.

---

## API

Todos los endpoints cuelgan de `/api` y hablan JSON.

| Método | Ruta | Descripción |
|---|---|---|
| `GET` | `/areas` | Áreas con saldo, entradas, salidas y nº de movimientos |
| `POST` | `/areas` | Crear área |
| `PUT` | `/areas/<id>` | Editar área |
| `DELETE` | `/areas/<id>` | Eliminar área **y sus movimientos** (cascada) |
| `GET` | `/movements` | Movimientos; admite `area_id`, `kind`, `from`, `to`, `q`, `limit` |
| `POST` | `/movements` | Registrar ingreso o gasto |
| `PUT` | `/movements/<id>` | Editar movimiento |
| `DELETE` | `/movements/<id>` | Eliminar movimiento |
| `GET` | `/stats/summary` | Saldos y niveles del panel (admite `months`) |
| `GET` | `/export.csv` | Exportación CSV (acepta los mismos filtros) |
| `GET` | `/health` | Sonda de salud |

`kind` es `income` o `expense`. `amount` siempre se envía positivo; la respuesta
incluye además `signed_amount`, ya con el signo aplicado.

Ejemplo:

```bash
curl -X POST http://localhost:8095/api/areas \
  -H 'Content-Type: application/json' \
  -d '{"name":"Metales","icon":"🪙","color":"#06b6d4","target":5000}'

curl -X POST http://localhost:8095/api/movements \
  -H 'Content-Type: application/json' \
  -d '{"area_id":1,"kind":"income","concept":"Venta plata","amount":300,"occurred_on":"2026-07-18"}'

curl -X POST http://localhost:8095/api/movements \
  -H 'Content-Type: application/json' \
  -d '{"area_id":1,"kind":"expense","concept":"Compra lingote","amount":120,"occurred_on":"2026-07-20"}'
```

Los errores llegan como `{"error": "mensaje"}` con su código HTTP: `400`
importe, fecha o tipo inválidos, `404` área inexistente, `409` nombre de área
duplicado.

### Migraciones

El esquema se actualiza solo al arrancar (`app/db.py`), con DDL idempotente que
se puede ejecutar tantas veces como haga falta. La versión inicial solo
registraba ingresos en una tabla `incomes`; al añadir los gastos, el arranque
renombra `incomes` → `movements`, `received_on` → `occurred_on` y añade la
columna `kind` marcando lo existente como `income`. No se pierde nada.

---

## Operación

```bash
docker compose ps                      # estado y salud
docker compose logs -f web             # logs de la app
docker compose exec db psql -U ingresos -d ingresos   # consola SQL
```

Copia de seguridad y restauración:

```bash
docker compose exec -T db pg_dump -U ingresos ingresos > backup.sql
cat backup.sql | docker compose exec -T db psql -U ingresos -d ingresos
```

Empezar de cero:

```bash
docker compose down -v && docker compose up -d
```
