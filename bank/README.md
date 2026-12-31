# Navegador para el banco (experimental)

Un Chromium aislado en Docker donde **tú** inicias sesión, y un mapeador que anota cómo está hecha la web del banco
para poder leer después saldo y movimientos. El mapeador no hace clic ni guarda tu clave.

```bash
docker compose -f bank/compose.yaml up -d --build        # levantar
cat personal/bank/vnc-password                           # clave de la pantalla
open http://localhost:6080/vnc.html?resize=scale         # ver el navegador
docker compose -f bank/compose.yaml exec bank node map.mjs   # mapear, DESPUÉS de iniciar sesión (Ctrl+C termina)
docker compose -f bank/compose.yaml stop                 # apagar
docker compose -f bank/compose.yaml down -v              # apagar y borrar sesión y cookies del navegador
```

## Inicio de sesión automático (opcional)

Escribe tu usuario y clave en `personal/bank-credentials.env` (sin comillas). El archivo debe existir aunque esté vacío:

```
BANK_USER=
BANK_PASSWORD=
```

- Entra solo cuando hace falta (por ejemplo, al ejecutar `bank:sync`), no al encender el contenedor.
- **Un solo intento.** Si falla no lo repite, para no bloquear tu usuario, hasta que entres a mano o edites el archivo.
- Solo escribe la clave en la dirección exacta del banco. Si el banco pide un código o un captcha, lo completas tú en el visor.
- La sesión se cierra tras 5 minutos sin tocar el visor ni leer datos.
- La clave está en texto plano en tu disco: protégelo con FileVault. Quien controle el contenedor o tu usuario del Mac puede leerla.

A mano: `docker compose -f bank/compose.yaml exec bank node session.mjs entrar` (o `salir`).

## Pasar los movimientos a la app

1. Crea en la app una cuenta en **VES** para el banco.
2. Crea `personal/bank-app.env` (ignorado por git; fuera de `personal/bank`, que es lo que ve el contenedor):
   ```
   APP_URL=https://tu-app
   CAPTURE_TOKEN=el-token-de-tu-app
   ACCOUNT_1234=id-de-la-cuenta
   ```
   `1234` son los últimos 4 dígitos de la cuenta del banco.
3. Ejecuta uno de estos comandos y entra al banco en el visor: espera hasta 5 minutos y abre la cuenta solo.
   ```bash
   npm run bank:sync -- --comprobar              # ¿se lee bien? no muestra datos
   npm run bank:sync                             # vista previa, no guarda
   npm run bank:sync -- --guardar --tasa 400     # guarda; la tasa (Bs por dólar) es opcional
   ```

Repetirlo no duplica. Todo entra "por revisar", y avisa si parece algo que ya anotaste a mano. No guarda si la lista está
incompleta o no cuadra con el saldo del banco. El banco cierra la sesión por inactividad: hay que entrar en cada sincronización.
El lector (`mercantil.mjs`) depende de la web actual de Mercantil; si cambia, falla con un error en vez de adivinar.

## Ver el saldo y los movimientos en la app

En Pagos, el botón **Consultar** (o **Actualizar**) pide una lectura: este equipo entra al banco si hace falta, abre tu
cuenta en Bs y manda el saldo y los movimientos. Usa la misma configuración que los pagos (`personal/bank-agent.env`).

- Solo entra al banco cuando lo pides. Los pagos y las búsquedas van primero.
- Es una copia para consultar: no crea movimientos en la app ni cambia tus cuentas. Para importarlos sigue `bank:sync`.
- Solo se ve con tu sesión de la app; el token del Atajo no puede leerlo.
- El banco muestra el mes en curso. La app conserva los días anteriores que ya leyó, hasta 100 movimientos.

## Pagos móviles

Siri o la app crean una orden → este equipo busca a la persona en los frecuentes del banco y, si no está, la app usa tu
lista propia → apruebas con Face ID → este equipo paga → si el banco pide la clave por SMS, la pones en la app (el iPhone
la ofrece sobre el teclado) o la dictas a Siri → la app guarda la referencia, los datos y la captura del comprobante.

Para encenderlo:

1. Pon en la app el secreto `BANK_AGENT_TOKEN` (largo y al azar, distinto de `CAPTURE_TOKEN`) y define tus topes en Pagos.
2. Completa `personal/bank-agent.env`. El archivo debe existir aunque esté vacío; sin datos, los pagos quedan apagados:
   ```
   APP_URL=https://tu-app
   BANK_AGENT_TOKEN=el-mismo-secreto
   BANK_ACCOUNT=
   ```
   `BANK_ACCOUNT` (últimos 4 dígitos) solo hace falta si tienes varias cuentas en Bs.
3. Reinicia: `docker compose -f bank/compose.yaml up -d --build --force-recreate`.

### Siri

`npm run siri:atajos` (en un Mac) crea dos Atajos en `personal/siri/`. Ábrelos con doble clic: piden la dirección de tu app
y tu `CAPTURE_TOKEN`, y se sincronizan con el iPhone por iCloud.

- **"Oye Siri, Pago móvil"** → dictas "500 bolívares a Ana Pérez" → Siri confirma y abre la app para que apruebes con Face ID.
- **"Oye Siri, Código del banco"** → dictas la clave del SMS. Es la alternativa a ponerla en la app.

El enlace se abre en Safari, no en la app instalada: inicia sesión ahí una vez. La notificación sí abre la app instalada.

Reglas:

- Solo paga órdenes aprobadas con Face ID y dentro de los topes. El token del Atajo puede pedir pagos, no aprobarlos.
- Compara monto, documento, teléfono y banco con la pantalla "Verifica tu operación"; si algo difiere, no confirma.
- Tras pulsar "Aceptar" comprueba que el banco reaccionó. Si es seguro que no se envió nada, lo pulsa una sola vez más;
  si tampoco responde, cancela el formulario y el pago queda como no enviado.
- La casilla de guardar contacto en el banco queda siempre sin marcar.
- Un pago que falla después de confirmarse queda "por verificar" y nunca se reintenta solo.
- El documento es V salvo que digas "extranjero" (E), "pasaporte" (P) o "jurídico" (J).

### Flujo de Mercantil (visto en diciembre de 2026)

Menú Tpago → Enviar Tpago, ruta `/payment/send-tpago`. Está en `tpago.mjs`; si la web cambia, falla antes de confirmar.

| Paso | Qué hay en pantalla |
|---|---|
| 1. Ingresa los datos | Monto (los dígitos entran como céntimos: `500` = 5,00), "Contactos frecuentes" o bien teléfono, tipo (V E P J C G R), documento y banco. **El banco viene en Mercantil por defecto.** Luego cuenta de origen y concepto (50 letras) |
| 2. Verifica tu operación | Cuenta, monto y destinatario. **Con un contacto frecuente, "Aceptar" ya paga** |
| 3. Ingresa tu clave temporal | Solo si no es frecuente: 8 dígitos por SMS, reenvío a los 180 segundos |
| Comprobante | "¡Listo! Tu Tpago fue exitoso", referencia de 12 dígitos, fecha y hora |

- Comisión vista: Bs 14 hasta Bs 4.667 y 0,3 % por encima. Se lee de la página en cada pago.
- En los movimientos salen dos líneas por pago: `PAGO MOVIL INTERBANCARIO` y `COMISION PAGO MOVIL INTERBANCARIO`.
  La referencia puede no coincidir con la del comprobante, y la fecha puede ser la del siguiente día hábil.
- Tras un rato sin uso pregunta "¿estás ahí?". Solo se responde que sí durante un pago que ya aprobaste.

## Otros detalles

Otro banco (solo mapear; cada banco necesita su lector): `BANK_URL=https://… BANK_HOSTS=dominio.com docker compose -f bank/compose.yaml up -d`.

- La pantalla solo se abre desde este equipo (`127.0.0.1`) y pide clave. No publiques el puerto 6080 en internet.
- El mapa queda en `personal/bank/map/` (ignorado por git): nombres de campos y tipos, sin montos, nombres, cuentas,
  cookies ni claves. De las pantallas con clave solo se anota qué campos hay, nunca lo escrito.
- El volumen `profile` guarda las cookies del navegador: trátalo como un dispositivo con tu sesión.
- No evade captchas ni controles del banco. Automatizar el acceso puede ir contra su contrato.
