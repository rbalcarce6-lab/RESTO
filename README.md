# Restaurante QR

Sistema de pedidos por QR para restaurantes, bares y locales de comida rápida. El cliente escanea el QR de su mesa, pide desde el celular y el personal gestiona cocina, mesas, cobros, menú y marca del local.

**Stack:** React 18 + Vite + Supabase (Postgres, Auth, Realtime, Storage y Edge Functions) + Mercado Pago Checkout Pro.

---

## Qué incluye

### Cliente (`/m/:slug/:mesa`)
- Menú con categorías, fotos, descripción, ingredientes y alérgenos.
- Carrito que sobrevive a recargas (localStorage).
- Pedido idempotente: doble toque o reintento no duplica.
- Seguimiento en vivo del pedido: recibido, preparando, listo, entregado, con ETA estimado.
- Botón para llamar al mozo y para pedir la cuenta.
- Pago manual por QR, tarjeta o efectivo (lo confirma caja) y pago online con Mercado Pago si el local lo habilita.
- Precios y totales calculados en el servidor.

### Cocina (`/staff` → Cocina)
- Columnas Nuevos / Preparando / Listos.
- Actualización por Supabase Realtime, con polling de respaldo cada 20 s.
- Sonido al entrar un pedido nuevo.
- Wake Lock para mantener la pantalla encendida.
- Avance de estado y anulación con devolución de stock.
- Alertas visuales para pedidos demorados.
- Impresión de comandas en impresora térmica de 80 mm, manual o automática al entrar un pedido.

### Mesas y caja (`/staff` → Mesas y caja)
- Abrir y cerrar mesas.
- Saldo por mesa y pagos pendientes.
- Confirmación y anulación de cobros pendientes.
- Seguimiento de pagos online pendientes de Mercado Pago.
- Alertas de “llama al mozo” y “pide la cuenta”.
- QR por mesa listo para escanear o imprimir.
- Limpieza automática de sesiones abandonadas (+12 h, sin pedidos activos y sin saldo).
- Aviso de estado de caja: con la caja cerrada no se pueden abrir mesas ni confirmar cobros en efectivo (los locales que todavía no activaron caja mantienen el comportamiento anterior).

### Caja y reportes (`/staff` → Caja)
- Visible solo para `owner` y `cashier`; el mozo no accede a la parte contable.
- Apertura de caja con fondo inicial y nota. Al abrir se abren todas las mesas del salón de una vez.
- Una sola caja abierta por local; se puede abrir y cerrar varias veces en el día.
- Mientras la caja está abierta, el QR de cada mesa puede abrir o reabrir la mesa automáticamente para pedir.
- Gastos, retiros y aportes de efectivo con descripción; se pueden anular mientras la caja esté abierta y quedan registrados como anulados.
- Efectivo esperado = fondo inicial + ventas en efectivo del turno + aportes − gastos − retiros.
- Arqueo y cierre: se ingresa el efectivo contado, se calcula la diferencia (sobrante/faltante) y se emite un ticket térmico de 80 mm. El cierre se bloquea si hay mesas con saldo pendiente o pedidos activos; si no, cierra todas las mesas del salón y anula los cobros pendientes.
- Los cobros en efectivo solo se permiten con una caja abierta (una vez que el local activó la caja).
- Historial de cierres con detalle de pagos, movimientos y métodos, y reimpresión del ticket.
- Reportes por rango de fechas (hasta 1 año): vendido, cobrado, ticket promedio, cancelados, saldo en mesas abiertas, ventas por día, por medio de pago, por categoría, por mesa y por hora, cierres del rango y platos vendidos.
- Exportación CSV de platos vendidos, ventas por día y medios de pago, e impresión térmica del resumen.
- El ticket de cierre guarda una foto del turno: cambiar el estado de un pago viejo no altera un cierre ya cerrado.

### Dueño (`/staff` → Dueño)
- La pestaña Dueño está protegida con un **PIN de 4 a 6 números**: se pide al abrirla, al volver desde otra pestaña y al recargar; se bloquea 60 s después de 5 intentos fallidos. Se crea la primera vez que entrás y se cambia desde **Dueño → Seguridad** (o se restablece con la contraseña de la cuenta desde “Olvidé mi PIN”).
- Ventas del día: pedidos, cobrado y platos más vendidos.
- Reseñas de los clientes con promedio y comentarios.
- Nombre, color de marca, logo, zona horaria, idiomas de la carta, flujo de cocina y activación de cobros online.
- Alta, edición y baja de platos: precio, stock, categoría, descripción, ingredientes, alérgenos, foto, disponibilidad y traducciones. La lista se agrupa por categoría y tiene buscador y filtros.
- Alta de mesas.
- Gestión de personal: el dueño crea cuentas de empleados con nombre, usuario y contraseña (sin email), les cambia la contraseña o los quita del local. También puede agregar por email a alguien que ya tenga su propia cuenta.
- Cambio de PIN del dueño.

### Personal y seguridad
- Login con Supabase Auth usando **usuario o email** (las cuentas creadas por el dueño usan un usuario interno), recuperación de contraseña y selector de local si el usuario tiene varias sucursales.
- Registro público de nuevos restaurantes en `/registro`: crean su cuenta, eligen nombre, identificador, mesas y flujo de cocina, y entran directo a su panel como dueños.
- Roles: `owner`, `cashier`, `kitchen`, `chef`, `waiter`.
- Flujos de cocina por local: `simple`, `chef` y `strict`.
- RLS: el personal solo ve datos de su local; los clientes anónimos no leen tablas directamente.
- Funciones `security definer` para toda la lógica sensible.
- PIN del dueño guardado con hash bcrypt (pgcrypto) en `owner_pins`, sin acceso directo para `anon` ni `authenticated`; se verifica solo por RPC y el restablecimiento exige la contraseña de la cuenta validada en el servidor.
- Token UUID de sesión de mesa para el cliente.
- Stock validado y descontado en la base.
- Storage con políticas por local para las fotos.

---

## Puesta en marcha

### 1. Crear el proyecto en Supabase
Creá un proyecto en https://supabase.com.

### 2. Ejecutar las migraciones
En **SQL Editor**, ejecutá en este orden:

1. `supabase/migrations/001_core.sql`
2. `supabase/migrations/002_product_ready.sql`
3. `supabase/migrations/003_payments.sql`
4. `supabase/migrations/004_ingredients.sql`
5. `supabase/migrations/005_i18n.sql`
6. `supabase/migrations/006_reviews.sql`
7. `supabase/migrations/007_kitchen_flow.sql`
8. `supabase/migrations/008_owner_pin.sql`
9. `supabase/migrations/009_caja_reportes.sql`
10. `supabase/migrations/010_staff_accounts.sql`

La migración 002 agrega las columnas y funciones que usa el panel del dueño, los llamados al mozo, las fotos y las métricas. También crea el bucket público `menu-photos` y sus políticas.

La migración 003 agrega los cobros online con Mercado Pago, el campo de moneda por local, la anulación de cobros pendientes y la reconciliación idempotente desde el webhook.

La migración 004 agrega los ingredientes removibles por plato: el dueño los carga desde **Dueño → Menú → Ingredientes**, el cliente destilda lo que no quiere y la cocina ve los cambios en rojo. También guarda una copia de las modificaciones en cada pedido.

La migración 005 agrega las traducciones del menú (inglés, francés e italiano) para platos y categorías. La 006 agrega las reseñas de los clientes (una por mesa/sesión, solo con la cuenta saldada). La 007 agrega el flujo de cocina configurable (`simple`, `chef`, `strict`) y el rol `chef`.

La migración 008 agrega el PIN del dueño: tabla `owner_pins` con hash bcrypt, bloqueo temporal tras 5 intentos fallidos y RPCs `owner_pin_state`, `create_owner_pin`, `verify_owner_pin`, `change_owner_pin` y `reset_owner_pin` (esta última valida la contraseña de la cuenta en el servidor).

La migración 009 agrega la caja y los reportes contables: tablas `cash_sessions` y `cash_movements` (con RLS solo para dueño y cajero), vínculo `payments.cash_session_id`, categoría histórica en `order_items.category`, y RPCs `open_cash_session`, `close_cash_session`, `add_cash_movement`, `void_cash_movement`, `cash_overview`, `cash_sessions_history`, `cash_session_detail` y `sales_report`. También actualiza `join_table`, `open_table`, `create_order`, `request_payment` y `confirm_payment` para respetar la caja abierta y evitar carreras con el cierre. No borra ni resetea datos existentes. La caja queda activada para un local recién cuando abre su primera sesión; antes de eso el local conserva el comportamiento anterior.

La migración 010 agrega las cuentas de empleados creadas por el dueño: tabla `staff_accounts` (sin permisos directos para `anon` ni `authenticated`), las RPCs `create_staff_account` y `set_staff_password` (solo dueño del local), y actualiza `list_staff` y `remove_staff`. Cada cuenta se guarda en Supabase Auth con un email técnico `usuario@staff.irnnova.store` y contraseña con hash bcrypt; la persona inicia sesión escribiendo solo su usuario. Al quitar a alguien se cierran sus sesiones y, si la cuenta fue creada por el local, queda deshabilitada sin borrar el usuario para conservar el historial contable. No borra ni resetea datos existentes.

> Si vas a crear otra instancia desde cero, ejecutá siempre 001 a 010, en ese orden. También podés usar `supabase db push` si trabajás con la CLI.

### 3. Configurar Auth
En **Authentication > Providers > Email**:
- Para pruebas podés desactivar “Confirm email”.
- Para producción configurá un SMTP propio y dejá la confirmación activada.

En **Authentication > URL Configuration**:
- Site URL: `http://localhost:5173` en desarrollo y tu dominio en producción.
- Redirect URLs: agregá `http://localhost:5173/staff` y `https://TU-DOMINIO/staff` (necesario para “Olvidé mi contraseña”), y `http://localhost:5173/registro` / `https://TU-DOMINIO/registro` para la confirmación de email del registro de restaurantes.

### 4. Variables de entorno
Copiá `.env.example` a `.env` y completá:

```env
VITE_SUPABASE_URL=https://TU-PROYECTO.supabase.co
VITE_SUPABASE_ANON_KEY=TU_ANON_KEY
```

Usá siempre la **anon key**. Nunca pongas la `service_role` en el frontend.

Opcional: si abrís el panel en `localhost` pero vas a escanear los QR desde un celular, agregá la dirección de tu PC en la red:

```env
VITE_PUBLIC_URL=http://192.168.1.50:5173
```

En desarrollo Vite detecta la IP de la red automáticamente; `VITE_PUBLIC_URL` sirve para fijarla a mano o para producción.

### 5. Instalar y ejecutar

```bash
npm install
npm run dev
```

### 6. Primer local
1. Abrí la portada y tocá **Registrar mi restaurante** (o entrá directo a `/registro`).
2. Creá tu cuenta y después completá los datos del local: nombre, identificador (ej: `mi-resto`), cantidad de mesas y flujo de cocina. El identificador se propone solo a partir del nombre.
3. Entrá al panel. La primera vez que abras **Dueño** te va a pedir crear tu **PIN de dueño** (4 a 6 números).
4. En **Dueño** cargá los platos, precios, fotos, categorías e ingredientes.
5. Entrá a **Mesas y caja**, abrí una mesa y tocá **QR**.
6. Escaneá el QR con el celular y probá un pedido.
7. Mirá la pantalla de **Cocina** y confirmá el cobro desde **Mesas y caja**.

Para sumar empleados, entrá a **Dueño → Personal** y creá la cuenta con nombre, usuario, contraseña y rol. La persona entra a `/staff` escribiendo ese usuario y contraseña, sin necesitar email ni crear su propio local. Si alguien ya tiene su propia cuenta con email, también se la puede agregar por email desde el mismo panel (esa persona crea su cuenta en `/staff` con el botón **Crear cuenta** y después el dueño la agrega).

También podés cargar platos por SQL:

```sql
insert into menu_items(local_id, name, description, price_cents, category, stock)
select id, 'Milanesa napolitana', 'Con papas fritas', 1450000, 'Principales', null
from locals where slug = 'mi-resto';
```

El precio se guarda en centavos: `$ 14.500 = 1450000`.

### 7. Cobros online con Mercado Pago (opcional)

Solo hace falta si vas a cobrar online. El flujo manual sigue funcionando sin esto.

1. Creá una aplicación en https://www.mercadopago.com.ar/developers/panel/app y obtené el Access Token.
2. Instalá y vinculá la CLI de Supabase:

```bash
npm install -g supabase
supabase login
supabase link --project-ref TU_PROJECT_REF
```

3. Configurá los secretos (nunca en el frontend):

```bash
supabase secrets set MP_ACCESS_TOKEN=APP_USR-... MP_WEBHOOK_SECRET=... SITE_URL=https://TU-DOMINIO MP_SANDBOX=false
```

- `MP_WEBHOOK_SECRET`: clave secreta del webhook de la aplicación de Mercado Pago.
- `SITE_URL`: dominio público sin barra final. Se usa para volver desde el checkout.
- `MP_SANDBOX=true` usa el link de pruebas (`sandbox_init_point`).

4. Desplegá las funciones:

```bash
supabase functions deploy mp-create-checkout
supabase functions deploy mp-webhook
```

`supabase/config.toml` deja el webhook sin JWT y el checkout con JWT.

5. En Mercado Pago, configurá la URL de notificaciones `https://TU_PROYECTO.supabase.co/functions/v1/mp-webhook` y seleccioná el evento de pagos.
6. En el panel **Dueño → Cobros**, activá “Aceptar pagos online con Mercado Pago”.
7. Probá con usuarios de prueba de Mercado Pago, `MP_SANDBOX=true` y una compra de sandbox. Verificá que el pago se confirme solo en **Mesas y caja**.

Notas:
- El importe y la moneda se validan contra la base antes de confirmar.
- Si el webhook no llega, el pago queda pendiente. Caja puede confirmarlo manualmente desde **Mesas y caja** (verificando primero en Mercado Pago) o anularlo.
- `MP_ALLOW_UNSIGNED=true` existe solo para pruebas locales sin firma. Nunca lo uses en producción.
- Checkout Pro está configurado para ARS. Si necesitás otra moneda, adaptá `locals.currency` y la cuenta de Mercado Pago.

### 8. Impresión de comandas

En **Cocina**:
- **Probar impresora** imprime un ticket de prueba.
- **Imprimir** en cada pedido imprime esa comanda.
- **Imprimir comandas nuevas** imprime automáticamente cuando entra un pedido nuevo.

El ticket está pensado para impresoras térmicas de 80 mm y usa el diálogo de impresión del navegador. Para impresión silenciosa (sin diálogo) necesitás un agente local o configurar Chrome/Edge en modo kiosco con la impresora predeterminada. El navegador no puede imprimir sin diálogo de forma confiable.

Los ingredientes que el cliente sacó se imprimen en negrita y recuadrados debajo del plato: **SIN cebolla**.

### 9. Ingredientes y pedidos personalizados

En **Dueño → Menú**, cada plato tiene el botón **Ingredientes**:

- Cargá los ingredientes una vez por plato.
- Todos se pueden sacar por defecto.
- Destildá **Se puede sacar** en los que van siempre, como el pan o la carne.

El cliente ve todos los ingredientes en la ficha del plato. Los fijos llevan candado y los removibles se destildan. Los platos con ingredientes removibles muestran **Elegir** en la carta; los demás siguen mostrando **Agregar** y se piden directo.

Si el mismo plato va con combinaciones distintas, el carrito lo muestra en líneas separadas: “Hamburguesa sin cebolla” y “Hamburguesa sin pepinillos”. La cocina y la comanda impresa muestran esas excepciones en rojo. Quitar ingredientes no cambia el precio, y el servidor valida que lo que se intenta quitar sea realmente removible.

---

## Despliegue

### Supabase
- Ejecutá las migraciones 001 a 009.
- Desplegá `mp-create-checkout` y `mp-webhook`.
- Configurá `MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET`, `SITE_URL` y, si corresponde, `MP_SANDBOX`.
- El webhook debe quedar sin verificación JWT; `supabase/config.toml` ya lo configura.

### Vercel
- Build command: `npm run build`
- Output directory: `dist`
- Variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`
- `vercel.json` ya redirige las rutas de React Router.

### Netlify
- Build command: `npm run build`
- Publish directory: `dist`
- Agregá una regla de redirección de `/*` a `/index.html`.

---

## Modelo de seguridad

- `anon` no tiene permisos directos sobre las tablas.
- El cliente usa solo RPCs: `join_table`, `get_menu`, `create_order`, `get_session`, `request_payment`, `call_staff`.
- El personal autenticado usa RPCs y lecturas permitidas por RLS.
- El token de sesión de mesa es un UUID; sin token no se puede pedir ni iniciar un checkout.
- Los precios, el total, el stock y la hora los calcula el servidor.
- El servidor valida que cada ingrediente que se intenta quitar exista en el plato y sea removible.
- Las fotos se guardan en `menu-photos` y solo el dueño del local puede subir o borrar archivos de su carpeta.
- `attach_checkout` y `reconcile_mp_payment` solo pueden ejecutarse con `service_role`; el navegador nunca recibe esa clave.
- El webhook valida la firma `x-signature` de Mercado Pago con HMAC SHA-256.
- Antes de confirmar un pago online se verifica que el importe y la moneda coincidan con el pago pendiente de la base.
- La confirmación es idempotente: los reintentos del webhook no duplican cobros.
- Si se agrega un pedido o se anula, los cobros pendientes anteriores se invalidan automáticamente.
- Caja puede confirmar un pago manual o anular un pendiente; el mozo no puede hacerlo.
- El PIN del dueño se guarda como hash bcrypt en `owner_pins` (tabla sin permisos para `anon` ni `authenticated`); la verificación y el cambio pasan por RPCs `security definer`. Tras 5 intentos fallidos se bloquea 60 s. El restablecimiento con “Olvidé mi PIN” valida la contraseña de la cuenta contra `auth.users` en el servidor, no solo en el navegador.
- El registro público (`/registro`) usa `create_local`, que exige usuario autenticado y lo asigna como `owner` del local nuevo; los identificadores son únicos y validados.
- Las cuentas de empleados creadas por el dueño se validan en el servidor con RPCs `security definer` que exigen rol `owner` en ese local. La contraseña se guarda con bcrypt en `auth.users` (nunca en tablas propias ni en el navegador) y `staff_accounts` no tiene permisos para `anon` ni `authenticated`. Al quitar a una persona se cierran sus sesiones y, si ya no pertenece a ningún local, la cuenta queda deshabilitada.

---

## Checklist antes de ofrecerlo a un cliente

### Funcional
- [ ] Ejecutar 001 a 010 en un Supabase limpio.
- [ ] Crear cuenta, confirmar email y recuperar contraseña.
- [ ] Crear una cuenta de empleado desde Dueño → Personal, entrar en /staff con usuario y contraseña, cambiarle la clave y quitarla (debe dejar de poder entrar).
- [ ] Probar el registro público en `/registro` y la creación del local.
- [ ] Configurar el PIN del dueño, verificar que se pida al abrir Dueño, cambiar el PIN y restablecerlo con la contraseña.
- [ ] Crear local y cargar al menos 10 platos con fotos.
- [ ] Abrir mesa, escanear QR desde dos celulares y pedir.
- [ ] Ver el pedido en Cocina y avanzar todos los estados.
- [ ] Anular un pedido y verificar que vuelve el stock.
- [ ] Probar stock limitado y plato agotado.
- [ ] Cargar ingredientes, quitar uno desde el celular y verlo en rojo en Cocina y en la comanda.
- [ ] Probar doble toque en “Enviar pedido” y confirmar que no duplica.
- [ ] Probar llamar al mozo y pedir la cuenta.
- [ ] Confirmar pago manual y cerrar mesa.
- [ ] Activar Mercado Pago, pagar en sandbox y verificar la confirmación automática.
- [ ] Verificar que un pago pendiente se anula al agregar otro pedido.
- [ ] Probar anular un cobro pendiente desde caja.
- [ ] Probar cerrar mesa con saldo como mozo (debe fallar) y como dueño (debe permitir).
- [ ] Probar dos locales y el selector de local.
- [ ] Probar roles: dueño, caja, cocina y mozo.
- [ ] Probar en celular real, con pantalla bloqueada y al volver a abrir.
- [ ] Cortar el Wi-Fi a mitad de un pedido y verificar reintento.
- [ ] Imprimir una comanda y probar el modo automático.

### Seguridad
- [ ] Confirmar que `anon` no puede leer `orders`, `menu_items`, `payments` ni `locals`.
- [ ] Intentar pedir con un token de otra mesa.
- [ ] Intentar iniciar un checkout con un token de otra mesa.
- [ ] Intentar modificar precios desde el cliente.
- [ ] Intentar subir una foto a la carpeta de otro local.
- [ ] Intentar ejecutar funciones de personal sin login.
- [ ] Confirmar que `anon` no puede leer `owner_pins` ni `staff_accounts` ni ejecutar las RPCs del PIN o de cuentas de personal.
- [ ] Probar 5 intentos fallidos de PIN y verificar el bloqueo temporal.
- [ ] Confirmar que `anon` y `authenticated` no pueden ejecutar `attach_checkout` ni `reconcile_mp_payment`.
- [ ] Probar un webhook con firma inválida (debe responder 401).
- [ ] Revisar que la `service_role` no esté en el frontend.

### Operación
- [ ] Configurar SMTP y confirmación de email.
- [ ] Configurar backups de Supabase.
- [ ] Definir zona horaria del local en el panel Dueño.
- [ ] Configurar la impresora térmica y el tamaño de papel.
- [ ] Probar la impresión del QR en el tamaño real.
- [ ] Configurar `SITE_URL` y la URL del webhook en Mercado Pago.
- [ ] Tener un plan de respaldo manual si se cae internet o Mercado Pago.

---

## Limitaciones actuales / próximos pasos

- **Impresión silenciosa**: el navegador muestra el diálogo de impresión. Para cocina sin intervención hace falta un agente local o Chrome/Edge en modo kiosco con impresora predeterminada.
- **Facturación electrónica**, impuestos y propinas.
- **División de cuenta** y pagos parciales: hoy un pago cubre el saldo completo de la mesa.
- **Reembolsos desde el panel**: se reflejan si Mercado Pago envía el webhook, pero no hay botón para iniciar un reembolso.
- **Rate limiting** a nivel de red y registro de auditoría.
- **Avisos por WhatsApp** y notificaciones push.
- **Pagos online solo en ARS** con Checkout Pro; otra moneda requiere adaptar la cuenta y la integración.
- Si el webhook no llega, el pago queda pendiente hasta que caja lo confirme o Mercado Pago reintente. Revisá los logs de la Edge Function.
- Los clientes consultan por polling (4 s con pedidos activos, 15 s en reposo); para cientos de locales conviene pasar a Realtime con broadcast por sesión.
- El límite actual es de 50 pedidos por sesión de mesa y 40 ítems por pedido.

---

## Validación realizada

- `npm run build` compila sin errores (86 módulos).
- Las migraciones 001, 002 y 003 se ejecutaron en un PostgreSQL 18 temporal con stubs de `auth`, `storage` y `supabase_realtime`.
- Se probaron: creación de local, apertura de mesa, menú, pedido idempotente, stock, llamado al mozo, pago manual, cobro, métricas, alta/baja de personal, cierre de mesa, expiración de sesiones, políticas RLS y subida de fotos.
- Para pagos online se probaron: reutilización de un pendiente, permiso exclusivo de `service_role`, link de checkout, confirmación idempotente, no degradar un pago ya cobrado, reembolso, invalidación automática de pendientes al agregar/cancelar pedidos, anulación desde caja y rechazo de pagos online deshabilitados.
- Las Edge Functions se validaron a nivel de sintaxis/empaquetado con esbuild, pero no se ejecutaron contra Mercado Pago real.
- La migración 008 (PIN del dueño) se probó en el Supabase real dentro de transacciones con rollback: creación, formato inválido, PIN duplicado, cambio, bloqueo a los 5 intentos, bloqueo vencido, restablecimiento con contraseña correcta/incorrecta, usuario sin rol `owner` y bloqueo de acceso para `anon`. En el navegador se verificó todo el flujo (crear PIN, verificar, cambio, bloqueo, “Olvidé mi PIN”, bloqueo al salir de Dueño y al recargar) con un usuario y local de prueba que se borraron al terminar.
- El registro público (`/registro`) se verificó de punta a punta en el navegador: validaciones, generación automática del identificador, identificador duplicado, creación del local y acceso al panel con un usuario de prueba eliminado después.

> Importante: la prueba SQL se hizo contra PostgreSQL con stubs y la integración de Mercado Pago no se probó end-to-end. Antes de venderlo, completá el checklist anterior en un Supabase de staging y hacé una compra de sandbox real.
