import type { Almacen } from "./almacen";
import { partesDeEjemplo } from "./ejemplo";
import { aplicarCambios, crearParte } from "./fusion";
import {
  ETIQUETAS, NIVELES, clasificar, reincidencias, urgenciaDeReincidencia, valoracion,
} from "./reglas";
import { ErrorSesion, entrar, llamar, salir, type Config } from "./sesion";
import { sincronizar } from "./sync";
import type { Clasificado, Parte, Urgencia } from "./tipos";

const DEPARTAMENTOS = ["Recepción", "Pisos", "Cocina", "Restaurante", "Mantenimiento", "Dirección", "Otro"];
const CLAVE_CONFIG = "mantenimiento-config";

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const esc = (s: unknown): string =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
const sev = (u: string): string => `style="--sev:var(--${u})"`;
const ord = (n: number): string => n + ".ª";
const fmt = (d: string): string =>
  d ? new Date(d + "T00:00:00").toLocaleDateString("es-ES", { day: "numeric", month: "short" }).replace(".", "") : "";
const hoy = (): string => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
const opciones = (lista: string[], sel: string, vacio: string): string =>
  `<option value="">${vacio}</option>` +
  lista.map((d) => `<option value="${esc(d)}"${d === sel ? " selected" : ""}>${esc(d)}</option>`).join("");

interface Filtro { u: string; c: string; o: string; v: string }
const FILTRO_INICIAL: Filtro = { u: "todas", c: "todas", o: "todos", v: "todos" };

let almacen: Almacen;
let partes: Parte[] = [];
let editando: string | null = null;
let expandida: string | null = null;
type Pestana = "hoy" | "partes" | "repiten" | "ajustes";
let pestana: Pestana = "hoy";
let filtro: Filtro = { ...FILTRO_INICIAL };
let config: Config = leerConfig();
let pendientes = 0;
let ultimaSync: number | null = null;
let errorSync = "";
let enCurso = false;
let persistente = true;
let temporizador: number | undefined;

function leerConfig(): Config {
  try {
    const c = JSON.parse(localStorage.getItem(CLAVE_CONFIG) ?? "{}") as Partial<Config>;
    return { url: c.url ?? "", token: c.token ?? "", usuario: c.usuario ?? "", rol: c.rol ?? "" };
  } catch {
    return { url: "", token: "", usuario: "", rol: "" };
  }
}
function guardarConfig(): void {
  try { localStorage.setItem(CLAVE_CONFIG, JSON.stringify(config)); } catch { /* sin almacenamiento */ }
}

// ---------- datos ----------
async function cargar(): Promise<void> {
  partes = (await almacen.todos()).filter((p) => !p.del);
  pendientes = (await almacen.sucios()).length;
}

async function cambiar(id: string, cambios: Partial<Parte>): Promise<void> {
  const actual = await almacen.obtener(id);
  if (!actual) return;
  await almacen.guardar(aplicarCambios(actual, cambios, Date.now()));
  await almacen.marcarSucio(id);
  programarSync();
}

// ---------- sincronización ----------
const puedeSincronizar = (): boolean => navigator.onLine && !!config.token && !enCurso;

function programarSync(): void {
  window.clearTimeout(temporizador);
  if (puedeSincronizar()) temporizador = window.setTimeout(() => void sincronizarAhora(), 1500);
}

async function sincronizarAhora(): Promise<void> {
  if (!puedeSincronizar()) { pintarEstado(); return; }
  enCurso = true;
  errorSync = "";
  pintarEstado();
  try {
    await sincronizar(almacen, config);
    ultimaSync = Date.now();
    await cargar();
    pintar();
    if ($<HTMLDetailsElement>("admin").open) void cargarAdmin();
  } catch (e) {
    errorSync = e instanceof Error ? e.message : "No se pudo sincronizar";
    if (e instanceof ErrorSesion) { // la sesión ya no vale: los datos del móvil se conservan
      config = { ...config, token: "", rol: "" };
      guardarConfig();
      pintarAjustes();
    }
  } finally {
    enCurso = false;
    pintarEstado();
  }
}

function pintarEstado(): void {
  const en = navigator.onLine;
  let clase = "gris";
  let texto: string;
  if (!persistente) texto = "Atención: este navegador no guarda datos, se perderán al cerrar";
  else if (!config.token && !errorSync) texto = en ? "Solo en este móvil · entra en Ajustes" : "Sin conexión · solo en este móvil";
  else if (errorSync) { clase = "rojo"; texto = errorSync; }
  else if (enCurso) { clase = "ambar"; texto = "Sincronizando…"; }
  else if (!en) { clase = "ambar"; texto = `Sin conexión · ${pendientes} ${pendientes === 1 ? "cambio" : "cambios"} sin enviar`; }
  else if (pendientes) { clase = "ambar"; texto = `${pendientes} ${pendientes === 1 ? "cambio" : "cambios"} sin enviar`; }
  else {
    clase = "verde";
    texto = ultimaSync
      ? "Sincronizado a las " + new Date(ultimaSync).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })
      : "Con conexión";
  }
  $("estado").innerHTML = `<span class="punto ${clase}"></span><span>${esc(texto)}</span>`;
  $<HTMLButtonElement>("sincro").disabled = !puedeSincronizar();
}

// ---------- pintado ----------
function insignias(p: Parte): string {
  return [
    p.cerr ? `<span class="b warn">Habitación cerrada</span>` : "",
    p.ext ? `<span class="b ext">Empresa externa</span>` : "",
    p.apl ? `<span class="b inv">Aplazada a invierno</span>` : "",
  ].join("");
}

function editorHtml(p: Parte): string {
  if (editando !== p.id) return "";
  return `<div class="ed" data-pid="${esc(p.id)}">
    <div class="dos"><label>Quién lo reportó<input type="text" data-f="por" value="${esc(p.por)}"></label>
    <label>Departamento<select data-f="dep">${opciones(DEPARTAMENTOS, p.dep, "Sin indicar")}</select></label></div>
    <label>Operario que lo gestiona<input type="text" data-f="op" list="ops" value="${esc(p.op)}" placeholder="Sin asignar"></label>
    <label class="chk"><input type="checkbox" data-f="cerr"${p.cerr ? " checked" : ""}> Cerrar la habitación (fuera de servicio)</label>
    <label class="chk"><input type="checkbox" data-f="ext"${p.ext ? " checked" : ""}> Avería para empresa externa</label>
    <label class="chk"><input type="checkbox" data-f="apl"${p.apl ? " checked" : ""}> Aplazar a invierno</label>
    <label>Nota (empresa, motivo o aviso)<input type="text" data-f="nota" value="${esc(p.nota)}"></label>
    <div><button type="button" class="ghost" data-fin="1">Listo</button></div></div>`;
}

/** Sin sesión (solo en este móvil) se puede quitar; con sesión, solo un responsable. */
const puedeBorrar = (): boolean => !config.token || config.rol === "responsable";

interface AyudaIA { causas: string[]; pasos: string[]; herramientas: string[]; seguridad: string; externo: boolean }
type EstadoAyuda = { estado: "cargando" } | { estado: "error"; msg: string } | { estado: "ok"; d: AyudaIA };
const ayudas = new Map<string, EstadoAyuda>();

function iaHtml(p: Parte): string {
  const a = ayudas.get(p.id);
  if (!a) return "";
  if (a.estado === "cargando") return `<div class="ia" role="status">Consultando a la IA…</div>`;
  if (a.estado === "error") return `<div class="ia err" role="alert">${esc(a.msg)}</div>`;
  const li = (xs: string[]): string => xs.map((x) => `<li>${esc(x)}</li>`).join("");
  return `<div class="ia">
    ${a.d.seguridad ? `<p class="seg"><b>Seguridad:</b> ${esc(a.d.seguridad)}</p>` : ""}
    ${a.d.causas.length ? `<b>Causas probables</b><ul>${li(a.d.causas)}</ul>` : ""}
    ${a.d.pasos.length ? `<b>Pasos</b><ol>${li(a.d.pasos)}</ol>` : ""}
    ${a.d.herramientas.length ? `<p><b>Herramientas:</b> ${a.d.herramientas.map(esc).join(", ")}</p>` : ""}
    ${a.d.externo ? `<p><b>Lo normal es llamar a una empresa especializada.</b></p>` : ""}
    <p class="aviso">Orientación de una IA: puede equivocarse. Manda el protocolo del hotel.</p></div>`;
}

async function pedirAyuda(id: string): Promise<void> {
  const actual = ayudas.get(id);
  if (actual && actual.estado !== "cargando") { ayudas.delete(id); pintar(); return; } // segunda pulsación: ocultar
  if (actual) return;
  ayudas.set(id, { estado: "cargando" });
  pintar();
  try {
    if (pendientes) await sincronizarAhora(); // el servidor lee el parte de su base de datos
    const d = await llamar<AyudaIA>(config, "/api/ayuda", { id });
    ayudas.set(id, { estado: "ok", d });
  } catch (e) {
    if (e instanceof ErrorSesion) { config = { ...config, token: "", rol: "" }; guardarConfig(); errorSync = e.message; pintarAjustes(); pintarEstado(); }
    ayudas.set(id, { estado: "error", msg: e instanceof TypeError ? "Sin conexión: la ayuda con IA solo funciona con internet" : e instanceof Error ? e.message : "No se pudo consultar" });
  }
  pintar();
}

function botonesHtml(p: Parte): string {
  return `<button class="ok" data-ge="${esc(p.id)}" aria-label="Gestionar el parte ${esc(p.c)}">Gestionar</button>` +
    (p.apl
      ? `<button class="ok" data-re="${esc(p.id)}">Reactivar</button>`
      : `<button class="ok" data-ok="${esc(p.id)}" aria-label="Cerrar el parte ${esc(p.c)}">Cerrar</button>`) +
    (config.token ? `<button class="ok" data-ia="${esc(p.id)}"${navigator.onLine ? "" : " disabled"} aria-label="Ayuda con IA para el parte ${esc(p.c)}">Ayuda IA</button>` : "") +
    (puedeBorrar() ? `<button class="x" data-id="${esc(p.id)}" aria-label="Quitar el parte ${esc(p.c)}">×</button>` : "");
}

function filaHtml(x: Clasificado): string {
  const p = x.p;
  const abierta = expandida === p.id || editando === p.id || ayudas.has(p.id);
  const quien = p.por || p.dep ? `Reportó: ${esc([p.por, p.dep].filter(Boolean).join(" · "))}` : "Reportó: sin indicar";
  const bs = insignias(p);
  return `<div class="row" data-row="${esc(p.id)}" ${sev(x.urg)}><span class="stripe"></span>
    <div class="cuerpo"><div class="t">${esc(p.ubi)} · ${esc(p.desc)}</div>
    <div class="resumen"><b>${ETIQUETAS[x.urg]}</b><span>${esc(x.cat)}</span><span>${fmt(p.fecha)}</span>${x.vez > 1 ? `<b>${ord(x.vez)} vez</b>` : ""}${p.op ? `<span>${esc(p.op)}</span>` : "<span>Sin operario</span>"}</div>
    ${bs ? `<div class="bs">${bs}</div>` : ""}
    ${abierta ? `<div class="mas-info"><div class="d">${esc(x.mot)}</div><div class="g">${quien}</div>
      ${p.nota ? `<div class="nota">${esc(p.nota)}</div>` : ""}<div class="id">${esc(p.c)}</div></div>
      <div class="acc ancha">${botonesHtml(p)}</div>${editorHtml(p)}${iaHtml(p)}` : ""}</div></div>`;
}

const historia = (x: Clasificado): string =>
  `${fmt(x.p.fecha)}${x.p.estado === "cerrado" ? ` → cerrado ${fmt(x.p.cierre)}` : x.p.apl ? " · aplazada" : " · abierta"}`;

function pintar(): void {
  const todos = partes.map(clasificar);
  const reps = reincidencias(todos);
  const vivos = todos.filter((x) => x.p.estado !== "cerrado");
  const orden = (a: Clasificado, b: Clasificado) => b.pts - a.pts || a.p.id.localeCompare(b.p.id);
  const r = vivos.filter((x) => !x.p.apl).sort(orden);
  const apl = vivos.filter((x) => x.p.apl).sort(orden);
  const cerrados = todos.length - vivos.length;
  const n: Partial<Record<Urgencia, number>> = {};
  r.forEach((x) => { n[x.urg] = (n[x.urg] ?? 0) + 1; });

  const fh = new Date().toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" });
  $("fechahoy").textContent = fh.charAt(0).toUpperCase() + fh.slice(1);
  $("leg").innerHTML = NIVELES.map((k) =>
    `<div class="kpi" ${sev(k)}><b>${n[k] ?? 0}</b><span>${ETIQUETAS[k]}</span></div>`).join("");
  const fuera = [...new Set(vivos.filter((x) => x.p.cerr).map((x) => x.p.ubi))];
  $("leg2").innerHTML =
    `<span>Habitaciones cerradas <b>${fuera.length}</b></span><span>Empresa externa <b>${vivos.filter((x) => x.p.ext).length}</b></span>` +
    `<span>Aplazadas a invierno <b>${apl.length}</b></span><span>Sin operario <b>${r.filter((x) => !x.p.op).length}</b></span><span>Cerrados <b>${cerrados}</b></span>`;
  $("fuera").textContent = fuera.length ? "Fuera de servicio: " + fuera.join(", ") : "";

  const f = r[0];
  $("first").innerHTML = f ? `<div class="first" ${sev(f.urg)}><div class="prio">Hacer primero</div>
    <div class="meta"><span class="tag sev">${ETIQUETAS[f.urg]}</span><span class="tag">${esc(f.cat)}</span>${insignias(f.p)}<span class="eyebrow">${esc(f.p.ubi)} · desde ${fmt(f.p.fecha)}</span></div>
    <h2>${esc(f.p.desc)}</h2><p class="why">${esc(f.mot)}${f.vez > 1 ? ` · ${ord(f.vez)} vez en este sitio` : ""}${f.p.op ? ` · Gestiona: ${esc(f.p.op)}` : ""}</p>
    <div class="acc" style="max-width:none;justify-content:flex-start">${botonesHtml(f.p)}</div>${editorHtml(f.p)}${iaHtml(f.p)}</div>` : "";

  $("reps").innerHTML = reps.length ? reps.map((x) =>
    `<div class="rep" ${sev(urgenciaDeReincidencia(x))}><div class="n">×${x.veces}<small>veces</small></div>
     <div><div class="t">${esc(x.ubi)} · ${esc(x.cat)}</div>
     <div class="d">Volvió tras cerrarse: ${x.reab} ${x.reab === 1 ? "vez" : "veces"}</div>
     <div class="v">${valoracion(x)}</div>
     <div class="fechas">${x.items.map((i) => `<div>${historia(i)}</div>`).join("")}</div></div></div>`).join("")
    : `<p class="vacio">Todavía no hay averías repetidas.</p>`;

  // filtros
  const cats = [...new Set(r.map((x) => x.cat))].sort();
  const ops = [...new Set(partes.map((p) => p.op).filter(Boolean))].sort();
  if (filtro.c !== "todas" && !cats.includes(filtro.c)) filtro.c = "todas";
  if (!["todos", "__sin"].includes(filtro.o) && !ops.includes(filtro.o)) filtro.o = "todos";
  $<HTMLSelectElement>("fcat").innerHTML = `<option value="todas">Todas las categorías</option>` + cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
  $<HTMLSelectElement>("fcat").value = filtro.c;
  $<HTMLSelectElement>("fop").innerHTML = `<option value="todos">Todos los operarios</option><option value="__sin">Sin asignar</option>` + ops.map((o) => `<option value="${esc(o)}">${esc(o)}</option>`).join("");
  $<HTMLSelectElement>("fop").value = filtro.o;
  $<HTMLSelectElement>("fver").value = filtro.v;
  document.querySelectorAll<HTMLButtonElement>("#fu button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.u === filtro.u)));
  $("ops").innerHTML = ops.map((o) => `<option value="${esc(o)}">`).join("");

  const pasa = (x: Clasificado): boolean =>
    (filtro.u === "todas" || x.urg === filtro.u) && (filtro.c === "todas" || x.cat === filtro.c) &&
    (filtro.o === "todos" || (filtro.o === "__sin" ? !x.p.op : x.p.op === filtro.o)) &&
    (filtro.v === "todos" || (filtro.v === "cerr" && x.p.cerr) || (filtro.v === "ext" && x.p.ext));
  const activo = filtro.u !== "todas" || filtro.c !== "todas" || filtro.o !== "todos" || filtro.v !== "todos";
  let html: string;
  if (activo) {
    const vis = r.filter(pasa);
    html = `<div class="sep">${vis.length} ${vis.length === 1 ? "parte" : "partes"} con este filtro</div>` +
      (vis.length ? vis.map(filaHtml).join("") : `<div class="sep">Ningún parte coincide</div>`);
  } else {
    const resto = r.slice(1);
    html = (resto.length ? `<div class="sep">Siguientes en el plan</div>` : `<div class="sep">No quedan partes abiertos</div>`) +
      resto.slice(0, 4).map(filaHtml).join("") +
      (resto.length > 4 ? `<div class="sep">Resto de partes</div>` + resto.slice(4).map(filaHtml).join("") : "");
  }
  $("lista").innerHTML = html;
  $("secapl").hidden = !apl.length;
  $("n-partes").textContent = r.length ? String(r.length) : "";
  $("n-rep").textContent = reps.length ? String(reps.length) : "";
  $("ver-partes").textContent = r.length > 1 ? `Ver los ${r.length - 1} partes siguientes` : "Ver todos los partes";
  $("apl").innerHTML = apl.map(filaHtml).join("");
  const dep = $<HTMLSelectElement>("dep");
  if (!dep.options.length) dep.innerHTML = opciones(DEPARTAMENTOS, "", "Departamento");
  pintarEstado();
}

function irA(t: Pestana): void {
  pestana = t;
  for (const id of ["hoy", "partes", "repiten", "ajustes"]) $("p-" + id).hidden = id !== t;
  document.querySelectorAll<HTMLButtonElement>("#tabs button").forEach((b) => {
    if (b.dataset.t === t) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  });
  $("fab").hidden = t === "ajustes" || !$("f").hidden;
  window.scrollTo(0, 0);
}

function hoja(abrir: boolean): void {
  $("f").hidden = !abrir;
  $("fab").hidden = abrir || pestana === "ajustes";
  if (abrir) $("desc").focus();
}

async function refrescar(): Promise<void> {
  await cargar();
  pintar();
}

// ---------- eventos ----------
async function accion(e: Event): Promise<void> {
  const d = (e.target as HTMLElement).dataset;
  if (d.ge) { editando = editando === d.ge ? null : d.ge; pintar(); return; }
  if (d.ia) { await pedirAyuda(d.ia); return; }
  if (d.fin) { editando = null; pintar(); return; }
  if (d.ok) {
    const p = partes.find((x) => x.id === d.ok);
    if (p) await cambiar(p.id, { estado: "cerrado", cierre: hoy() < p.fecha ? p.fecha : hoy(), cerr: false, apl: false });
    await refrescar();
    return;
  }
  if (d.re) { await cambiar(d.re, { apl: false }); await refrescar(); return; }
  if (d.id && puedeBorrar()) {
    if (editando === d.id) editando = null;
    await cambiar(d.id, { del: true });
    await refrescar();
    return;
  }
  const el = e.target as HTMLElement;
  const fila = el.closest<HTMLElement>("[data-row]");
  if (fila && !el.closest("button,input,select,label,.ed,.ia")) {
    const id = fila.dataset.row as string;
    expandida = expandida === id ? null : id;
    pintar();
  }
}

async function editar(e: Event): Promise<void> {
  const el = e.target as HTMLInputElement | HTMLSelectElement;
  const campo = el.dataset.f;
  const pid = el.closest<HTMLElement>(".ed")?.dataset.pid;
  if (!campo || !pid) return;
  const valor = el instanceof HTMLInputElement && el.type === "checkbox" ? el.checked : el.value.trim();
  await cambiar(pid, { [campo]: valor } as Partial<Parte>);
  if (el instanceof HTMLInputElement && el.type === "text") {
    await cargar(); // al escribir en un campo de texto no se repinta, para no perder el foco
    pintarEstado();
    return;
  }
  await refrescar();
}

async function anadir(e: Event): Promise<void> {
  e.preventDefault();
  const v = (id: string): string => $<HTMLInputElement>(id).value.trim();
  if (!v("desc")) { $("desc").focus(); return; }
  const p = crearParte({
    desc: v("desc"), ubi: v("ubi") || "Sin ubicación", fecha: v("fec") || hoy(),
    ocu: $<HTMLInputElement>("ocu").checked, por: v("per"), dep: $<HTMLSelectElement>("dep").value, op: v("op"),
  }, Date.now());
  await almacen.guardar(p);
  await almacen.marcarSucio(p.id);
  for (const id of ["ubi", "desc", "per", "op"]) $<HTMLInputElement>(id).value = "";
  $<HTMLSelectElement>("dep").value = "";
  $<HTMLInputElement>("ocu").checked = false;
  $<HTMLInputElement>("fec").value = hoy();
  hoja(false);
  programarSync();
  await refrescar();
}

async function cargarEjemplo(): Promise<void> {
  for (const p of partesDeEjemplo()) {
    const actual = await almacen.obtener(p.id);
    if (!actual) { await almacen.guardar(p); await almacen.marcarSucio(p.id); }
  }
  programarSync();
  await refrescar();
}

// ---------- sesión y administración ----------
const fechaHora = (ts: number): string =>
  new Date(ts * 1000).toLocaleString("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function pintarAjustes(): void {
  const dentro = !!config.token;
  $("form-login").hidden = dentro;
  $("sesion-ok").hidden = !dentro;
  $("sesion-info").textContent = dentro
    ? `Sesión iniciada: ${config.usuario} (${config.rol})`
    : "La app guarda todo en este móvil. Para compartir los partes con otros móviles, entra con tu usuario.";
  $("admin").hidden = !(dentro && config.rol === "responsable");
  if (!$("admin").hidden) void cargarAdmin();
}

function mensajeLogin(texto: string): void { $("login-msg").textContent = texto; }

async function hacerEntrada(): Promise<void> {
  const usuario = $<HTMLInputElement>("srv-user").value.trim();
  const clave = $<HTMLInputElement>("srv-pass").value;
  const url = $<HTMLInputElement>("srv-url").value.trim();
  if (!usuario || !clave) { mensajeLogin("Escribe usuario y contraseña"); return; }
  mensajeLogin("Entrando…");
  try {
    const s = await entrar(url, usuario, clave);
    config = { url, ...s };
    guardarConfig();
    $<HTMLInputElement>("srv-pass").value = ""; // la contraseña no se conserva
    mensajeLogin("");
    errorSync = "";
    pintarAjustes();
    void sincronizarAhora();
  } catch (e) {
    $<HTMLInputElement>("srv-pass").value = "";
    mensajeLogin(e instanceof TypeError ? "No se puede conectar con el servidor" : e instanceof Error ? e.message : "No se pudo entrar");
  }
}

async function hacerSalida(): Promise<void> {
  await salir(config);
  config = { url: config.url, token: "", usuario: "", rol: "" };
  guardarConfig();
  errorSync = "";
  pintarAjustes();
  await refrescar();
}

interface UsuarioApi { nombre: string; rol: string; activo: boolean }
interface RegistroApi { ts: number; usuario: string; accion: string; detalle: string }

async function cargarAdmin(): Promise<void> {
  try {
    const [us, reg] = await Promise.all([
      llamar<UsuarioApi[]>(config, "/api/usuarios"),
      llamar<RegistroApi[]>(config, "/api/registro?limite=40"),
    ]);
    $("lista-usuarios").innerHTML = us.map((u) =>
      `<div class="fila-u"><span>${esc(u.nombre)} · ${esc(u.rol)}${u.activo ? "" : " · desactivado"}</span>` +
      (u.nombre.toLowerCase() === config.usuario.toLowerCase() ? "" :
        `<button type="button" class="ghost" data-estado="${esc(u.nombre)}" data-activo="${u.activo ? "0" : "1"}">${u.activo ? "Desactivar" : "Activar"}</button>`) +
      `</div>`).join("");
    $("lista-registro").innerHTML = reg.map((r) =>
      `<div class="fila-r"><b>${esc(fechaHora(r.ts))}</b> ${esc(r.usuario)} · ${esc(r.accion)}${r.detalle ? " · " + esc(r.detalle) : ""}</div>`).join("") ||
      "Sin actividad todavía";
  } catch (e) {
    if (e instanceof ErrorSesion) { errorSync = e.message; config = { ...config, token: "", rol: "" }; guardarConfig(); pintarAjustes(); pintarEstado(); return; }
    $("admin-msg").textContent = e instanceof Error ? e.message : "No se pudo cargar";
  }
}

async function crearUsuario(): Promise<void> {
  const usuario = $<HTMLInputElement>("nu-nombre").value.trim();
  const clave = $<HTMLInputElement>("nu-clave").value;
  const rol = $<HTMLSelectElement>("nu-rol").value;
  $("admin-msg").textContent = "";
  try {
    await llamar(config, "/api/usuarios", { usuario, clave, rol });
    $<HTMLInputElement>("nu-nombre").value = "";
    $<HTMLInputElement>("nu-clave").value = "";
    $("admin-msg").textContent = "Usuario creado. Díselo en persona, no por mensaje.";
    await cargarAdmin();
  } catch (e) {
    $("admin-msg").textContent = e instanceof Error ? e.message : "No se pudo crear";
  }
}

async function cambiarEstadoUsuario(e: Event): Promise<void> {
  const d = (e.target as HTMLElement).dataset;
  if (!d.estado) return;
  try {
    await llamar(config, `/api/usuarios/${encodeURIComponent(d.estado)}/estado`, { activo: d.activo === "1" });
    await cargarAdmin();
  } catch (err) {
    $("admin-msg").textContent = err instanceof Error ? err.message : "No se pudo cambiar";
  }
}

let confirmando: number | undefined;
async function vaciar(): Promise<void> {
  const b = $<HTMLButtonElement>("vaciar");
  if (confirmando === undefined) {
    b.textContent = "¿Seguro? Pulsa otra vez";
    confirmando = window.setTimeout(() => { confirmando = undefined; b.textContent = "Vaciar datos de este móvil"; }, 4000);
    return;
  }
  window.clearTimeout(confirmando);
  confirmando = undefined;
  b.textContent = "Vaciar datos de este móvil";
  await almacen.vaciar();
  editando = null;
  await refrescar();
}

export async function iniciar(a: Almacen, esPersistente: boolean): Promise<void> {
  almacen = a;
  persistente = esPersistente;
  await cargar();
  const primeraVez = (await almacen.meta<boolean>("iniciado")) !== true;
  if (primeraVez) {
    await almacen.fijarMeta("iniciado", true);
    await cargarEjemplo(); // la primera vez se parte de los datos de ejemplo
  }
  $<HTMLInputElement>("fec").value = hoy();
  $<HTMLInputElement>("srv-url").value = config.url;
  pintarAjustes();
  pintar();

  $("f").addEventListener("submit", (e) => void anadir(e));
  $("reset").addEventListener("click", () => { filtro = { ...FILTRO_INICIAL }; pintar(); });
  $("fu").addEventListener("click", (e) => {
    const u = (e.target as HTMLElement).dataset.u;
    if (u) { filtro.u = u; pintar(); }
  });
  $("fcat").addEventListener("change", (e) => { filtro.c = (e.target as HTMLSelectElement).value; pintar(); });
  $("fop").addEventListener("change", (e) => { filtro.o = (e.target as HTMLSelectElement).value; pintar(); });
  $("fver").addEventListener("change", (e) => { filtro.v = (e.target as HTMLSelectElement).value; pintar(); });
  $("tabs").addEventListener("click", (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>("[data-t]")?.dataset.t as Pestana | undefined;
    if (t) irA(t);
  });
  $("ver-partes").addEventListener("click", () => irA("partes"));
  $("fab").addEventListener("click", () => hoja(true));
  $("cerrar-f").addEventListener("click", () => hoja(false));
  for (const id of ["first", "lista", "apl"]) {
    $(id).addEventListener("click", (e) => void accion(e));
    $(id).addEventListener("change", (e) => void editar(e));
  }
  $("sincro").addEventListener("click", () => void sincronizarAhora());
  $("entrar").addEventListener("click", () => void hacerEntrada());
  $("srv-pass").addEventListener("keydown", (e) => { if ((e as KeyboardEvent).key === "Enter") void hacerEntrada(); });
  $("salir").addEventListener("click", () => void hacerSalida());
  $("admin").addEventListener("toggle", () => { if ($<HTMLDetailsElement>("admin").open) void cargarAdmin(); });
  $("crear-usuario").addEventListener("click", () => void crearUsuario());
  $("lista-usuarios").addEventListener("click", (e) => void cambiarEstadoUsuario(e));
  $("ejemplo").addEventListener("click", () => void cargarEjemplo());
  $("vaciar").addEventListener("click", () => void vaciar());
  window.addEventListener("online", () => { pintarEstado(); programarSync(); });
  window.addEventListener("offline", pintarEstado);
  window.setInterval(() => { if (puedeSincronizar()) void sincronizarAhora(); }, 60000);
  if (puedeSincronizar()) void sincronizarAhora();
}
