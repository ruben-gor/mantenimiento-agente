# Agente de mantenimiento para hostelería

[![Tests](https://github.com/ruben-gor/mantenimiento-agente/actions/workflows/tests.yml/badge.svg)](https://github.com/ruben-gor/mantenimiento-agente/actions/workflows/tests.yml)
[![Demo](https://img.shields.io/badge/demo-probar%20en%20el%20m%C3%B3vil-1456c8)](https://ruben-gor.github.io/mantenimiento-agente/)

App de partes de mantenimiento para un hotel que **funciona sin conexión** y
sincroniza cuando vuelve la cobertura. Clasifica cada parte por urgencia, cuenta
las averías que se repiten y, con conexión, un asistente de IA sugiere causas y
pasos al operario.

**[Probar la demo](https://ruben-gor.github.io/mantenimiento-agente/)** · se abre en
el móvil y guarda los datos solo en ese navegador, sin servidor.

<p>
<img src="capturas/01-hoy.png" alt="Pantalla Hoy con el reparto por urgencia y la avería más grave" width="24%">
<img src="capturas/02-partes.png" alt="Lista de partes abiertos con filtros" width="24%">
<img src="capturas/03-repiten.png" alt="Averías que se repiten en el mismo sitio" width="24%">
<img src="capturas/04-ayuda-ia.png" alt="Ayuda de la IA con causas, pasos y aviso de seguridad" width="24%">
</p>

Lo hice porque trabajo de técnico de mantenimiento en un hotel: los partes llegan
por WhatsApp o en papel, se pierden, y nadie sabe si una avería ya se arregló tres
veces. En las zonas del hotel donde no hay cobertura, una app que necesite internet
no sirve.

> Todos los datos, nombres y averías del ejemplo son ficticios. Es un proyecto de
> portafolio, no el producto completo.

## Qué incluye

| Parte | Tecnología | Para qué |
|---|---|---|
| `app/` + `src/` | TypeScript, IndexedDB, service worker (PWA) | App instalable en el móvil; guarda todo en el teléfono |
| `servidor/` | Python, FastAPI, SQLite | Sincroniza los móviles entre sí |
| `mantenimiento_agente/` | Python | Clasificador por reglas, memoria SQLite y modo opcional con modelo de lenguaje, desde la línea de comandos |

## Cómo funciona sin conexión

- Todo se guarda en el móvil (IndexedDB). Sin cobertura se puede crear, gestionar y
  cerrar partes; las reglas de urgencia y el contador de reincidencias también
  funcionan sin red.
- Cada cambio queda en una cola. Al volver la conexión, la app envía lo pendiente
  y recibe lo de los demás móviles. La barra de arriba muestra si hay conexión y
  cuántos cambios faltan por enviar.
- **Conflictos:** cada campo guarda cuándo se cambió y gana el cambio más reciente
  de cada campo. Si un móvil asigna el operario sin conexión y otro añade una
  nota a la vez, se conservan los dos cambios. La misma regla está en
  `src/fusion.ts` y en `servidor/fusion.py`, y los dos tienen tests.
- Los borrados son marcas, no se eliminan, para que lleguen a todos los móviles.
- Un cambio hecho mientras se está sincronizando no se pierde: sigue pendiente.

## Diseño

Pensado para el móvil: barra de pestañas abajo (**Hoy**, **Partes**, **Repiten**,
**Ajustes**) y un botón **+** para añadir un parte. *Hoy* muestra lo más urgente y
el reparto por gravedad; *Partes* tiene los filtros fijos arriba y filas compactas
que se abren al tocarlas; *Repiten* muestra las averías que vuelven.

## Puesta en marcha

```bash
pip install -r servidor/requirements.txt
python -m servidor.usuarios crear Ana --rol responsable     # pide la contraseña por teclado
uvicorn servidor.app:crear_app --factory --port 8000
```

Abre `http://localhost:8000` (la app la sirve el propio servidor) y en
**Ajustes y servidor** entra con tu usuario. El responsable crea después los
usuarios de los operarios desde **Administración**. Para usarla en el móvil
necesita HTTPS (por ejemplo detrás de un proxy como Caddy o Nginx); sin HTTPS el
navegador no instala el service worker y el acceso viajaría sin cifrar.

Sin servidor la app también funciona: guarda los datos solo en ese móvil.

Para modificar la app:

```bash
npm install
npm run typecheck   # comprueba los tipos
npm run build       # genera app/app.js
npm test            # tests de la app
```

`app/app.js` ya está compilado en el repositorio para poder probar sin instalar nada.

## Seguridad

- **Cuentas por usuario** con dos roles. El *operario* crea, gestiona y cierra
  partes. El *responsable* además quita partes, crea y desactiva usuarios y ve el
  registro de cambios.
- **Contraseñas** con scrypt y sal propia; mínimo 10 caracteres. La app nunca las
  guarda en el móvil. La sesión es un token aleatorio que caduca a los 30 días; en
  la base de datos solo se guarda su resumen, así que un volcado no sirve para entrar.
- **Desactivar un usuario o cambiar su contraseña** cierra sus sesiones al instante.
  Los partes que ya tenía en el móvil se conservan.
- **Límite de intentos:** 5 fallos por usuario o 30 por IP en 15 minutos bloquean el
  acceso temporalmente. El error es el mismo exista o no el usuario.
- **Registro de cambios:** quién entró, quién creó o editó qué parte (código y
  campos, sin copiar el contenido de las notas) y los accesos fallidos.
- **Cabeceras:** CSP, `nosniff`, anti-iframe, sin caché en la API y HSTS tras HTTPS.
  Las peticiones y los datos se validan con límites de tamaño.
- **Copia de seguridad:** `python -m servidor.copia` (programable con cron) guarda
  una copia coherente y conserva las últimas 14. Contiene los resúmenes de
  contraseñas: guárdala con los mismos cuidados.
- La base de datos se crea con permisos solo para el usuario del servidor.

Gestión desde la terminal del servidor: `python -m servidor.usuarios listar | clave
NOMBRE | desactivar NOMBRE | activar NOMBRE`.

## Ayuda con IA para el operario (opcional)

Con sesión iniciada y conexión, cada parte tiene un botón **Ayuda IA** que muestra
causas probables, pasos, herramientas y un aviso de seguridad. Si la avería ya
ocurrió antes en ese sitio, la IA lo sabe y lo tiene en cuenta.

- Se activa en el servidor: `pip install anthropic` y `ANTHROPIC_API_KEY=...`. Sin
  clave, el botón avisa de que no está activada; el resto de la app no cambia.
- A la IA solo llegan datos técnicos sacados de la base de datos: ubicación,
  descripción, si hay huésped y los últimos partes del mismo sitio. No se envía quién
  reportó, el operario, las notas ni nada de huéspedes. El navegador solo manda el id.
- Tope diario de consultas por usuario y total (`MANT_IA_TOPE_USUARIO`, por defecto 30;
  `MANT_IA_TOPE_TOTAL`, por defecto 200) para controlar el coste.
- Es orientación, no una orden: con gas, electricidad o riesgo para las personas
  manda el protocolo del hotel, y la respuesta lo recuerda.

## Por qué está hecho así

**Primero sin conexión, no al revés.** En un hotel hay sótanos, cámaras frigoríficas
y zonas sin cobertura. La app guarda en el móvil y sincroniza después, así que el
operario nunca se queda esperando a que cargue una pantalla. El servidor es un
añadido para compartir entre móviles, no el sitio donde vive la app.

**Cada campo guarda su hora, no el parte entero.** Dos operarios pueden editar el
mismo parte sin conexión: si uno asigna operario y otro escribe una nota, al
sincronizar se conservan los dos cambios. La alternativa sencilla (gana el último
que sincroniza) habría borrado trabajo ajeno sin avisar. La misma regla de fusión
está escrita dos veces, en `src/fusion.ts` y en `servidor/fusion.py`, y las dos
tienen tests, porque móvil y servidor tienen que llegar al mismo resultado.

**Los borrados son marcas, no desapariciones.** Si un parte se borrase de verdad,
el móvil que estuvo sin cobertura lo volvería a subir en la siguiente
sincronización.

**La IA sugiere, no decide.** Clasificar por reglas es instantáneo, gratis y
funciona sin conexión, así que eso lo hacen las reglas. La IA solo entra cuando el
operario la pide, para lo que una regla no sabe hacer: causas probables y pasos. Y
nunca manda sobre el protocolo del hotel en una avería de gas o electricidad.

**El contador de reincidencias es el motivo de todo esto.** Saber que una avería
volvió dos veces después de darla por cerrada dice más que cualquier informe: la
reparación no atacó la causa.

## Memoria y averías que se repiten

El agente cuenta cuántas veces se repite una avería en el mismo sitio y categoría,
y cuántas veces **volvió después de cerrarse**, para ver si una reparación se hizo bien:

| Ubicación | Categoría | Veces | Volvió tras cerrarse | Valoración |
|---|---|---|---|---|
| Cocina | fontanería | 3 | 2 | La reparación no se sostiene: revisar la causa |
| Habitación 305 | fontanería | 2 | 1 | Volvió tras cerrarse: vigilar |

La memoria guarda solo datos técnicos (ubicación, avería, cómo se cerró). No guarda
nombres de huéspedes.

## Línea de comandos (Python)

```bash
python -m mantenimiento_agente datos/partes_ejemplo.csv          # modo por reglas
python -m mantenimiento_agente datos/partes_ejemplo.csv --memoria historial.db
pip install anthropic
export ANTHROPIC_API_KEY=...                                     # tu propia clave
python -m mantenimiento_agente datos/partes_ejemplo.csv --llm    # con modelo
```

Requiere Python 3.10 o superior. El modo `--llm` usa un modelo de lenguaje y, si
falla la red o la respuesta no es válida, vuelve al modo por reglas.

## Tests

Los dos conjuntos se ejecutan solos en cada cambio con GitHub Actions
(`.github/workflows/tests.yml`), que además comprueba que `app/app.js` esté
compilado a partir de `src/`.

```bash
pip install pytest httpx fastapi
pytest              # Python: clasificador, memoria, servidor, cuentas, seguridad y fusión
npm test            # TypeScript: reglas, fusión, sesión y sincronización con servidor simulado
```

## Limitaciones

- Los operarios, personas y datos del ejemplo son inventados.
- El registro anota quién sincronizó el cambio, no quién lo hizo si se acumularon
  varios sin conexión desde un mismo móvil. El límite de intentos vive en memoria:
  se reinicia al reiniciar el servidor y asume un solo proceso.
- La sesión se guarda en el móvil (localStorage). Si el móvil se pierde, desactiva
  al usuario desde Administración. No hay doble factor ni recuperación de
  contraseña por correo; un responsable la cambia desde la terminal.
- Los datos del móvil (IndexedDB) no van cifrados: depende del bloqueo del móvil.
  Con Capacitor podrían guardarse en una base cifrada.
- Esto es una base razonable para un hotel pequeño, no una auditoría de seguridad.
- La IA (la ayuda de la app y el modo `--llm` de la terminal) está probada con un
  modelo simulado, no contra la API real. Revisa las respuestas antes de fiarte.
  Falta que la IA consulte los manuales de los equipos del hotel.
- En iPhone, el sistema puede borrar los datos de una web que no se use durante
  semanas. Para un uso diario real convendría empaquetarla con Capacitor.
- Las reglas están pensadas para castellano y para un hotel.

## Licencia

Todos los derechos reservados. Se puede leer y ejecutar para evaluarlo; el uso
comercial y la redistribución requieren permiso. Ver [LICENSE](LICENSE).

Autor: Rubén Gordón Aldana
