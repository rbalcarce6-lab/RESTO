# Restaurante QR (React + Supabase)

Pedidos por QR para restaurantes: **Cliente** (escanea y pide), **Cocina** (pantalla en vivo), **Mesas y caja**.
Multi-local desde el diseño: cada restaurante crea su propio local y solo ve sus datos.

## Qué resuelve respecto del prototipo
- Precios y totales los calcula el **servidor** (`create_order`); el cliente solo manda ids y cantidades.
- **Sesión de mesa con token**: el cliente solo ve su mesa; las mesas las abre el personal (`auto_open=false`).
- Personal con **login y roles** (owner, cashier, kitchen, waiter) y RLS: nadie escribe directo en las tablas.
- Pedido **idempotente** (doble toque o reintento no duplican) y carrito que sobrevive a recargas.
- Hora del **servidor**, stock validado en la base, tiempo estimado (ETA) por cola, cocina con sonido, pantalla activa y aviso de desconexión.

## Puesta en marcha
1. Creá un proyecto en https://supabase.com. En **SQL Editor**, pegá y ejecutá `supabase/migrations/001_core.sql`.
2. En Authentication > Providers > Email, para pruebas podés desactivar "Confirm email".
3. Copiá `.env.example` a `.env` y completá la URL y la anon key (Project Settings > API). **Nunca** uses la `service_role` en el frontend.
4. `npm install` y `npm run dev`.
5. Abrí `/staff`, creá tu cuenta y tu local (nombre, identificador, cantidad de mesas).
6. Cargá el menú en **Table Editor > menu_items** (precio en centavos: $12.900 = 1290000) o por SQL:
   ```sql
   insert into menu_items(local_id,name,description,price_cents,stock)
   select id,'Milanesa napolitana','Con papas fritas',1450000,null from locals where slug='mi-resto';
   ```
7. En `/staff` > Mesas y caja: **Abrir mesa**, tocá **QR** y escaneá. Pedí desde el celular y mirá la pantalla de Cocina.

## Despliegue
Vercel o Netlify: `npm run build`, carpeta `dist`, variables `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY`. `vercel.json` ya redirige las rutas.

## Qué NO está hecho (no vender sin esto)
- **Pasarela de pago real** (Mercado Pago / QR interoperable): hoy el cobro QR/tarjeta lo confirma Caja a mano. Falta una Edge Function con webhook firmado que llame a `confirm_payment` con `service_role`.
- **Facturación electrónica (ARCA)**, impuestos y propinas.
- **Panel del dueño**: editar menú/stock desde la app, reportes, ventas del día, alta de personal (hoy: Table Editor y SQL).
- Filtro por estación, notas del cliente, reseñas, avisos por WhatsApp, impresión de comandas.
- **Límite de frecuencia** (rate limiting) a nivel de red, y registro de auditoría.
- Los clientes consultan por *polling* (4 s con pedidos activos, 15 s en reposo); para cientos de locales conviene pasar a Realtime con broadcast por sesión.

## Sin probar
Este código **no se ejecutó contra un Supabase real**. Antes de usarlo con clientes:
- Ejecutá la migración y corregí cualquier error de SQL.
- Probá con 2 celulares + 1 tablet de cocina; cortá el Wi-Fi a mitad de un pedido.
- Intentá fraudes: otra mesa, otro local, llamar a las funciones de personal sin login, mandar cantidades negativas.
- Probá con 50 a 100 clientes simulados y tené un plan en papel de respaldo.
