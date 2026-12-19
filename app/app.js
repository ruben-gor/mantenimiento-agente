"use strict";
(() => {
  // src/almacen.ts
  var AlmacenMemoria = class {
    constructor() {
      this.partes = /* @__PURE__ */ new Map();
      this.pendientes = /* @__PURE__ */ new Set();
      this.metas = /* @__PURE__ */ new Map();
    }
    async todos() {
      return [...this.partes.values()].map((p) => structuredClone(p));
    }
    async obtener(id) {
      const p = this.partes.get(id);
      return p ? structuredClone(p) : void 0;
    }
    async guardar(p) {
      this.partes.set(p.id, structuredClone(p));
    }
    async sucios() {
      return [...this.pendientes];
    }
    async marcarSucio(id) {
      this.pendientes.add(id);
    }
    async limpiar(id) {
      this.pendientes.delete(id);
    }
    async meta(clave) {
      return this.metas.get(clave);
    }
    async fijarMeta(clave, valor) {
      this.metas.set(clave, valor);
    }
    async vaciar() {
      this.partes.clear();
      this.pendientes.clear();
      this.metas.clear();
    }
  };
  var NOMBRE = "mantenimiento";
  function abrirDB() {
    return new Promise((ok, error) => {
      const rq = indexedDB.open(NOMBRE, 1);
      rq.onupgradeneeded = () => {
        const db = rq.result;
        db.createObjectStore("partes", { keyPath: "id" });
        db.createObjectStore("sucios", { keyPath: "id" });
        db.createObjectStore("meta");
      };
      rq.onsuccess = () => ok(rq.result);
      rq.onerror = () => error(rq.error);
    });
  }
  var AlmacenIDB = class {
    constructor(db) {
      this.db = db;
    }
    pedir(tabla, modo, fn) {
      return new Promise((ok, error) => {
        const t = this.db.transaction(tabla, modo);
        const rq = fn(t.objectStore(tabla));
        t.oncomplete = () => ok(rq.result);
        t.onerror = () => error(t.error);
        t.onabort = () => error(t.error);
      });
    }
    todos() {
      return this.pedir("partes", "readonly", (s) => s.getAll());
    }
    obtener(id) {
      return this.pedir("partes", "readonly", (s) => s.get(id));
    }
    async guardar(p) {
      await this.pedir("partes", "readwrite", (s) => s.put(p));
    }
    async sucios() {
      const filas = await this.pedir("sucios", "readonly", (s) => s.getAll());
      return filas.map((f) => f.id);
    }
    async marcarSucio(id) {
      await this.pedir("sucios", "readwrite", (s) => s.put({ id }));
    }
    async limpiar(id) {
      await this.pedir("sucios", "readwrite", (s) => s.delete(id));
    }
    meta(clave) {
      return this.pedir("meta", "readonly", (s) => s.get(clave));
    }
    async fijarMeta(clave, valor) {
      await this.pedir("meta", "readwrite", (s) => s.put(valor, clave));
    }
    async vaciar() {
      for (const t of ["partes", "sucios", "meta"]) await this.pedir(t, "readwrite", (s) => s.clear());
    }
  };
  async function abrirAlmacen() {
    try {
      if (typeof indexedDB === "undefined") throw new Error("sin IndexedDB");
      return { almacen: new AlmacenIDB(await abrirDB()), persistente: true };
    } catch {
      return { almacen: new AlmacenMemoria(), persistente: false };
    }
  }

  // src/fusion.ts
  var CAMPOS = [
    "c",
    "fecha",
    "ubi",
    "desc",
    "ocu",
    "estado",
    "cierre",
    "por",
    "dep",
    "op",
    "cerr",
    "ext",
    "apl",
    "nota",
    "del"
  ];
  function fusionar(a, b) {
    const r = { ...a, upd: { ...a.upd } };
    for (const k of CAMPOS) {
      const tb = b.upd[k] ?? 0;
      if (tb > (r.upd[k] ?? 0)) {
        r[k] = b[k];
        r.upd[k] = tb;
      }
    }
    return r;
  }
  function tieneMasNuevo(a, b) {
    return CAMPOS.some((k) => (a.upd[k] ?? 0) > (b.upd[k] ?? 0));
  }
  function aplicarCambios(p, cambios, ahora) {
    const r = { ...p, upd: { ...p.upd } };
    for (const [k, v] of Object.entries(cambios)) {
      if (!CAMPOS.includes(k)) continue;
      r[k] = v;
      r.upd[k] = Math.max(ahora, (p.upd[k] ?? 0) + 1);
    }
    return r;
  }
  function nuevoId() {
    const c = globalThis.crypto;
    if (c?.randomUUID) return c.randomUUID();
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }
  function crearParte(datos, ahora) {
    const id = datos.id ?? nuevoId();
    const base2 = {
      id,
      c: "P-" + id.replace(/[^a-z0-9]/gi, "").slice(0, 4).toUpperCase(),
      fecha: new Date(ahora).toISOString().slice(0, 10),
      ubi: "Sin ubicaci\xF3n",
      desc: "",
      ocu: false,
      estado: "abierto",
      cierre: "",
      por: "",
      dep: "",
      op: "",
      cerr: false,
      ext: false,
      apl: false,
      nota: "",
      del: false,
      upd: {}
    };
    const p = { ...base2, ...datos, id, upd: {} };
    for (const k of CAMPOS) p.upd[k] = ahora;
    return p;
  }

  // src/ejemplo.ts
  var FILAS = [
    ["H001", "2026-11-10", "Cocina", "Fuga de agua bajo el fregadero", false, "cerrado", "2026-11-12", { por: "Sara", dep: "Cocina", op: "Marcos" }],
    ["H002", "2026-11-25", "Cocina", "Fuga de agua en el desag\xFCe del fregadero", false, "cerrado", "2026-11-26", { por: "Sara", dep: "Cocina", op: "Marcos" }],
    ["H003", "2026-11-18", "Habitaci\xF3n 305", "Grifo de la ducha que gotea", false, "cerrado", "2026-11-19", { por: "Ana", dep: "Pisos", op: "Luc\xEDa" }],
    ["H004", "2026-11-20", "Habitaci\xF3n 118", "Sin agua caliente en la ducha", true, "cerrado", "2026-11-21", { por: "Ana", dep: "Pisos", op: "Marcos" }],
    ["H005", "2026-11-28", "Habitaci\xF3n 402", "El aire acondicionado no funciona", true, "cerrado", "2026-11-29", { por: "Ana", dep: "Pisos", op: "Luc\xEDa" }],
    ["P001", "2026-12-01", "Habitaci\xF3n 101", "Bombilla fundida en el ba\xF1o", false, "abierto", "", { por: "Ana", dep: "Pisos" }],
    ["P002", "2026-12-01", "Habitaci\xF3n 214", "Olor a gas en la cocina del apartamento", true, "abierto", "", { por: "Ana", dep: "Pisos", op: "Marcos", cerr: true, nota: "Habitaci\xF3n cerrada hasta revisar la instalaci\xF3n de gas" }],
    ["P003", "2026-12-02", "Piscina", "El riego del jard\xEDn no funciona", false, "abierto", "", { por: "Luis", dep: "Direcci\xF3n", apl: true, nota: "Se arregla en la temporada de invierno" }],
    ["P004", "2026-12-02", "Habitaci\xF3n 305", "Grifo de la ducha que gotea", true, "abierto", "", { por: "Ana", dep: "Pisos" }],
    ["P005", "2026-12-02", "Ascensor 2", "Ascensor con ruido al subir", false, "abierto", "", { por: "Pablo", dep: "Recepci\xF3n", ext: true, nota: "Empresa de ascensores: revisi\xF3n del motor" }],
    ["P006", "2026-12-03", "Habitaci\xF3n 118", "Sin agua caliente en la ducha", true, "abierto", "", { por: "Ana", dep: "Pisos", op: "Marcos" }],
    ["P007", "2026-12-03", "Recepci\xF3n", "Enchufe con chispas al conectar el ordenador", false, "abierto", "", { por: "Pablo", dep: "Recepci\xF3n", op: "Luc\xEDa" }],
    ["P008", "2026-12-03", "Habitaci\xF3n 220", "La puerta no cierra bien", true, "abierto", "", { por: "Pablo", dep: "Recepci\xF3n" }],
    ["P009", "2026-12-04", "Cocina", "Fuga de agua bajo el fregadero", false, "abierto", "", { por: "Sara", dep: "Cocina", op: "Marcos", ext: true, nota: "Fontanero externo: revisar el desag\xFCe general" }],
    ["P010", "2026-12-04", "Habitaci\xF3n 402", "El aire acondicionado no funciona", true, "abierto", "", { por: "Ana", dep: "Pisos", op: "Luc\xEDa", cerr: true }],
    ["P011", "2026-12-04", "Terraza", "Silla de la terraza rota", false, "abierto", "", { por: "Sara", dep: "Restaurante", apl: true, nota: "Esperar al cierre de temporada" }],
    ["P012", "2026-12-05", "Pasillo planta 1", "Apag\xF3n en la planta", false, "abierto", "", { por: "Luis", dep: "Direcci\xF3n", op: "Luc\xEDa" }]
  ];
  function partesDeEjemplo() {
    return FILAS.map(([c, fecha, ubi, desc, ocu, estado, cierre, extra]) => crearParte({ id: "demo-" + c, c, fecha, ubi, desc, ocu, estado, cierre, ...extra }, 1));
  }

  // src/reglas.ts
  var CATEGORIAS = {
    "fontaner\xEDa": ["agua", "fuga", "grifo", "ducha", "cisterna", "inodoro", "desague", "atasco", "tuberia", "calentador"],
    "electricidad": ["luz", "bombilla", "enchufe", "chispa", "cuadro", "diferencial", "apagon", "cortocircuito", "cable"],
    "climatizaci\xF3n": ["aire acondicionado", "calefaccion", "termostato", "climatizador", "split", "radiador"],
    "ascensor": ["ascensor", "elevador"],
    "gas": ["gas\\b"],
    "mobiliario y cerrajer\xEDa": ["puerta", "cerradura", "llave", "cama", "armario", "silla", "ventana", "persiana"],
    "piscina y exteriores": ["piscina", "jardin", "terraza", "riego"]
  };
  var SENALES = [
    ["olor a gas", 70, "posible fuga de gas"],
    ["fuga de gas", 70, "fuga de gas"],
    ["chispa", 65, "riesgo el\xE9ctrico (chispas)"],
    ["humo", 65, "humo"],
    ["cortocircuito", 60, "cortocircuito"],
    ["inundacion", 60, "inundaci\xF3n"],
    ["atrapad", 65, "personas atrapadas"],
    ["sin agua", 35, "sin agua"],
    ["sin luz", 35, "sin luz"],
    ["apagon", 35, "apag\xF3n"],
    ["sin calefaccion", 35, "sin calefacci\xF3n"],
    ["fuga", 35, "fuga de agua"],
    ["no cierra", 30, "la puerta no cierra"],
    ["atasco", 25, "atasco"],
    ["no funciona", 15, "no funciona"],
    ["gotea", 15, "gotea"],
    ["ruido", 10, "ruido an\xF3malo"],
    ["averia", 15, "aver\xEDa"]
  ];
  var ETIQUETAS = {
    critica: "Cr\xEDtica",
    alta: "Alta",
    media: "Media",
    baja: "Baja"
  };
  var NIVELES = ["critica", "alta", "media", "baja"];
  var normalizar = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  var contiene = (texto, clave) => new RegExp("\\b" + clave).test(texto);
  var nivelPorPuntos = (p) => p >= 60 ? "critica" : p >= 35 ? "alta" : p >= 15 ? "media" : "baja";
  function categoria(texto) {
    let mejor = "otros";
    let n = 0;
    for (const [cat, claves] of Object.entries(CATEGORIAS)) {
      const c = claves.filter((k) => contiene(texto, k)).length;
      if (c > n) {
        mejor = cat;
        n = c;
      }
    }
    return mejor;
  }
  function clasificar(p) {
    const t = normalizar(p.desc);
    let pts = 0;
    const mot = [];
    for (const [clave, puntos, motivo] of SENALES) {
      if (contiene(t, clave)) {
        pts = Math.max(pts, puntos);
        mot.push(motivo);
      }
    }
    if (p.ocu) {
      pts += 15;
      mot.push("habitaci\xF3n ocupada");
    }
    return {
      p,
      cat: categoria(t),
      urg: nivelPorPuntos(pts),
      pts,
      mot: mot.join(", ") || "sin se\xF1ales de urgencia",
      vez: 1
    };
  }
  function reincidencias(todos) {
    const grupos = /* @__PURE__ */ new Map();
    for (const x of todos) {
      const k = x.p.ubi + "|" + x.cat;
      grupos.set(k, [...grupos.get(k) ?? [], x]);
    }
    const salida = [];
    for (const lista of grupos.values()) {
      const it = [...lista].sort((a, b) => a.p.fecha.localeCompare(b.p.fecha) || a.p.id.localeCompare(b.p.id));
      const cierres = [];
      let reab = 0;
      it.forEach((x, i) => {
        x.vez = i + 1;
        if (cierres.some((c) => c <= x.p.fecha)) reab++;
        if (x.p.estado === "cerrado" && x.p.cierre) cierres.push(x.p.cierre);
      });
      if (it.length > 1) salida.push({ ubi: it[0].p.ubi, cat: it[0].cat, veces: it.length, reab, items: it });
    }
    return salida.sort((a, b) => b.reab - a.reab || b.veces - a.veces || a.ubi.localeCompare(b.ubi));
  }
  var valoracion = (r) => r.reab >= 2 ? "La reparaci\xF3n no se sostiene: revisar la causa" : r.reab === 1 ? "Vigilar: la reparaci\xF3n no aguant\xF3" : "Aviso repetido, sigue abierta";
  var urgenciaDeReincidencia = (r) => r.reab >= 2 ? "critica" : r.reab === 1 ? "alta" : "media";

  // src/sesion.ts
  var ErrorSesion = class extends Error {
  };
  var base = (url) => url.replace(/\/$/, "");
  async function mensaje(r, defecto) {
    try {
      const d = await r.json();
      if (typeof d.detail === "string") return d.detail;
    } catch {
    }
    return defecto;
  }
  async function entrar(url, usuario, clave, http = fetch) {
    const r = await http(base(url) + "/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usuario, clave })
    });
    if (!r.ok) throw new Error(await mensaje(r, "No se pudo entrar (" + r.status + ")"));
    const d = await r.json();
    return { token: d.token, usuario: d.usuario, rol: d.rol };
  }
  async function salir(config2, http = fetch) {
    try {
      await http(base(config2.url) + "/api/logout", { method: "POST", headers: cabecera(config2) });
    } catch {
    }
  }
  var cabecera = (config2) => ({
    "Content-Type": "application/json",
    Authorization: "Bearer " + config2.token
  });
  async function llamar(config2, ruta, cuerpo, http = fetch) {
    const r = await http(base(config2.url) + ruta, {
      method: cuerpo === void 0 ? "GET" : "POST",
      headers: cabecera(config2),
      body: cuerpo === void 0 ? void 0 : JSON.stringify(cuerpo)
    });
    if (r.status === 401) throw new ErrorSesion("Sesi\xF3n caducada. Entra de nuevo en Ajustes");
    if (!r.ok) throw new Error(await mensaje(r, "El servidor respondi\xF3 " + r.status));
    return await r.json();
  }

  // src/sync.ts
  async function sincronizar(almacen2, config2, http = fetch) {
    if (!config2.token) throw new Error("Falta iniciar sesi\xF3n");
    const ids = await almacen2.sucios();
    const enviados = [];
    for (const id of ids) {
      const p = await almacen2.obtener(id);
      if (p) enviados.push(p);
    }
    const desde = await almacen2.meta("desde") ?? 0;
    const datos = await llamar(
      config2,
      "/api/sync",
      { desde, partes: enviados },
      http
    );
    for (const p of enviados) {
      const actual = await almacen2.obtener(p.id);
      if (!actual || !tieneMasNuevo(actual, p)) await almacen2.limpiar(p.id);
    }
    for (const remoto of datos.partes) {
      const local = await almacen2.obtener(remoto.id);
      const final = local ? fusionar(local, remoto) : remoto;
      await almacen2.guardar(final);
      if (local && tieneMasNuevo(final, remoto)) await almacen2.marcarSucio(final.id);
    }
    await almacen2.fijarMeta("desde", datos.rev);
    return { enviados: enviados.length, recibidos: datos.partes.length };
  }

  // src/ui.ts
  var DEPARTAMENTOS = ["Recepci\xF3n", "Pisos", "Cocina", "Restaurante", "Mantenimiento", "Direcci\xF3n", "Otro"];
  var CLAVE_CONFIG = "mantenimiento-config";
  var $ = (id) => document.getElementById(id);
  var esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  var sev = (u) => `style="--sev:var(--${u})"`;
  var ord = (n) => n + ".\xAA";
  var fmt = (d) => d ? (/* @__PURE__ */ new Date(d + "T00:00:00")).toLocaleDateString("es-ES", { day: "numeric", month: "short" }).replace(".", "") : "";
  var hoy = () => {
    const d = /* @__PURE__ */ new Date();
    return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  };
  var opciones = (lista, sel, vacio) => `<option value="">${vacio}</option>` + lista.map((d) => `<option value="${esc(d)}"${d === sel ? " selected" : ""}>${esc(d)}</option>`).join("");
  var FILTRO_INICIAL = { u: "todas", c: "todas", o: "todos", v: "todos" };
  var almacen;
  var partes = [];
  var editando = null;
  var expandida = null;
  var pestana = "hoy";
  var filtro = { ...FILTRO_INICIAL };
  var config = leerConfig();
  var pendientes = 0;
  var ultimaSync = null;
  var errorSync = "";
  var enCurso = false;
  var persistente = true;
  var temporizador;
  function leerConfig() {
    try {
      const c = JSON.parse(localStorage.getItem(CLAVE_CONFIG) ?? "{}");
      return { url: c.url ?? "", token: c.token ?? "", usuario: c.usuario ?? "", rol: c.rol ?? "" };
    } catch {
      return { url: "", token: "", usuario: "", rol: "" };
    }
  }
  function guardarConfig() {
    try {
      localStorage.setItem(CLAVE_CONFIG, JSON.stringify(config));
    } catch {
    }
  }
  async function cargar() {
    partes = (await almacen.todos()).filter((p) => !p.del);
    pendientes = (await almacen.sucios()).length;
  }
  async function cambiar(id, cambios) {
    const actual = await almacen.obtener(id);
    if (!actual) return;
    await almacen.guardar(aplicarCambios(actual, cambios, Date.now()));
    await almacen.marcarSucio(id);
    programarSync();
  }
  var puedeSincronizar = () => navigator.onLine && !!config.token && !enCurso;
  function programarSync() {
    window.clearTimeout(temporizador);
    if (puedeSincronizar()) temporizador = window.setTimeout(() => void sincronizarAhora(), 1500);
  }
  async function sincronizarAhora() {
    if (!puedeSincronizar()) {
      pintarEstado();
      return;
    }
    enCurso = true;
    errorSync = "";
    pintarEstado();
    try {
      await sincronizar(almacen, config);
      ultimaSync = Date.now();
      await cargar();
      pintar();
      if ($("admin").open) void cargarAdmin();
    } catch (e) {
      errorSync = e instanceof Error ? e.message : "No se pudo sincronizar";
      if (e instanceof ErrorSesion) {
        config = { ...config, token: "", rol: "" };
        guardarConfig();
        pintarAjustes();
      }
    } finally {
      enCurso = false;
      pintarEstado();
    }
  }
  function pintarEstado() {
    const en = navigator.onLine;
    let clase = "gris";
    let texto;
    if (!persistente) texto = "Atenci\xF3n: este navegador no guarda datos, se perder\xE1n al cerrar";
    else if (!config.token && !errorSync) texto = en ? "Solo en este m\xF3vil \xB7 entra en Ajustes" : "Sin conexi\xF3n \xB7 solo en este m\xF3vil";
    else if (errorSync) {
      clase = "rojo";
      texto = errorSync;
    } else if (enCurso) {
      clase = "ambar";
      texto = "Sincronizando\u2026";
    } else if (!en) {
      clase = "ambar";
      texto = `Sin conexi\xF3n \xB7 ${pendientes} ${pendientes === 1 ? "cambio" : "cambios"} sin enviar`;
    } else if (pendientes) {
      clase = "ambar";
      texto = `${pendientes} ${pendientes === 1 ? "cambio" : "cambios"} sin enviar`;
    } else {
      clase = "verde";
      texto = ultimaSync ? "Sincronizado a las " + new Date(ultimaSync).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" }) : "Con conexi\xF3n";
    }
    $("estado").innerHTML = `<span class="punto ${clase}"></span><span>${esc(texto)}</span>`;
    $("sincro").disabled = !puedeSincronizar();
  }
  function insignias(p) {
    return [
      p.cerr ? `<span class="b warn">Habitaci\xF3n cerrada</span>` : "",
      p.ext ? `<span class="b ext">Empresa externa</span>` : "",
      p.apl ? `<span class="b inv">Aplazada a invierno</span>` : ""
    ].join("");
  }
  function editorHtml(p) {
    if (editando !== p.id) return "";
    return `<div class="ed" data-pid="${esc(p.id)}">
    <div class="dos"><label>Qui\xE9n lo report\xF3<input type="text" data-f="por" value="${esc(p.por)}"></label>
    <label>Departamento<select data-f="dep">${opciones(DEPARTAMENTOS, p.dep, "Sin indicar")}</select></label></div>
    <label>Operario que lo gestiona<input type="text" data-f="op" list="ops" value="${esc(p.op)}" placeholder="Sin asignar"></label>
    <label class="chk"><input type="checkbox" data-f="cerr"${p.cerr ? " checked" : ""}> Cerrar la habitaci\xF3n (fuera de servicio)</label>
    <label class="chk"><input type="checkbox" data-f="ext"${p.ext ? " checked" : ""}> Aver\xEDa para empresa externa</label>
    <label class="chk"><input type="checkbox" data-f="apl"${p.apl ? " checked" : ""}> Aplazar a invierno</label>
    <label>Nota (empresa, motivo o aviso)<input type="text" data-f="nota" value="${esc(p.nota)}"></label>
    <div><button type="button" class="ghost" data-fin="1">Listo</button></div></div>`;
  }
  var puedeBorrar = () => !config.token || config.rol === "responsable";
  var ayudas = /* @__PURE__ */ new Map();
  function iaHtml(p) {
    const a = ayudas.get(p.id);
    if (!a) return "";
    if (a.estado === "cargando") return `<div class="ia" role="status">Consultando a la IA\u2026</div>`;
    if (a.estado === "error") return `<div class="ia err" role="alert">${esc(a.msg)}</div>`;
    const li = (xs) => xs.map((x) => `<li>${esc(x)}</li>`).join("");
    return `<div class="ia">
    ${a.d.seguridad ? `<p class="seg"><b>Seguridad:</b> ${esc(a.d.seguridad)}</p>` : ""}
    ${a.d.causas.length ? `<b>Causas probables</b><ul>${li(a.d.causas)}</ul>` : ""}
    ${a.d.pasos.length ? `<b>Pasos</b><ol>${li(a.d.pasos)}</ol>` : ""}
    ${a.d.herramientas.length ? `<p><b>Herramientas:</b> ${a.d.herramientas.map(esc).join(", ")}</p>` : ""}
    ${a.d.externo ? `<p><b>Lo normal es llamar a una empresa especializada.</b></p>` : ""}
    <p class="aviso">Orientaci\xF3n de una IA: puede equivocarse. Manda el protocolo del hotel.</p></div>`;
  }
  async function pedirAyuda(id) {
    const actual = ayudas.get(id);
    if (actual && actual.estado !== "cargando") {
      ayudas.delete(id);
      pintar();
      return;
    }
    if (actual) return;
    ayudas.set(id, { estado: "cargando" });
    pintar();
    try {
      if (pendientes) await sincronizarAhora();
      const d = await llamar(config, "/api/ayuda", { id });
      ayudas.set(id, { estado: "ok", d });
    } catch (e) {
      if (e instanceof ErrorSesion) {
        config = { ...config, token: "", rol: "" };
        guardarConfig();
        errorSync = e.message;
        pintarAjustes();
        pintarEstado();
      }
      ayudas.set(id, { estado: "error", msg: e instanceof TypeError ? "Sin conexi\xF3n: la ayuda con IA solo funciona con internet" : e instanceof Error ? e.message : "No se pudo consultar" });
    }
    pintar();
  }
  function botonesHtml(p) {
    return `<button class="ok" data-ge="${esc(p.id)}" aria-label="Gestionar el parte ${esc(p.c)}">Gestionar</button>` + (p.apl ? `<button class="ok" data-re="${esc(p.id)}">Reactivar</button>` : `<button class="ok" data-ok="${esc(p.id)}" aria-label="Cerrar el parte ${esc(p.c)}">Cerrar</button>`) + (config.token ? `<button class="ok" data-ia="${esc(p.id)}"${navigator.onLine ? "" : " disabled"} aria-label="Ayuda con IA para el parte ${esc(p.c)}">Ayuda IA</button>` : "") + (puedeBorrar() ? `<button class="x" data-id="${esc(p.id)}" aria-label="Quitar el parte ${esc(p.c)}">\xD7</button>` : "");
  }
  function filaHtml(x) {
    const p = x.p;
    const abierta = expandida === p.id || editando === p.id || ayudas.has(p.id);
    const quien = p.por || p.dep ? `Report\xF3: ${esc([p.por, p.dep].filter(Boolean).join(" \xB7 "))}` : "Report\xF3: sin indicar";
    const bs = insignias(p);
    return `<div class="row" data-row="${esc(p.id)}" ${sev(x.urg)}><span class="stripe"></span>
    <div class="cuerpo"><div class="t">${esc(p.ubi)} \xB7 ${esc(p.desc)}</div>
    <div class="resumen"><b>${ETIQUETAS[x.urg]}</b><span>${esc(x.cat)}</span><span>${fmt(p.fecha)}</span>${x.vez > 1 ? `<b>${ord(x.vez)} vez</b>` : ""}${p.op ? `<span>${esc(p.op)}</span>` : "<span>Sin operario</span>"}</div>
    ${bs ? `<div class="bs">${bs}</div>` : ""}
    ${abierta ? `<div class="mas-info"><div class="d">${esc(x.mot)}</div><div class="g">${quien}</div>
      ${p.nota ? `<div class="nota">${esc(p.nota)}</div>` : ""}<div class="id">${esc(p.c)}</div></div>
      <div class="acc ancha">${botonesHtml(p)}</div>${editorHtml(p)}${iaHtml(p)}` : ""}</div></div>`;
  }
  var historia = (x) => `${fmt(x.p.fecha)}${x.p.estado === "cerrado" ? ` \u2192 cerrado ${fmt(x.p.cierre)}` : x.p.apl ? " \xB7 aplazada" : " \xB7 abierta"}`;
  function pintar() {
    const todos = partes.map(clasificar);
    const reps = reincidencias(todos);
    const vivos = todos.filter((x) => x.p.estado !== "cerrado");
    const orden = (a, b) => b.pts - a.pts || a.p.id.localeCompare(b.p.id);
    const r = vivos.filter((x) => !x.p.apl).sort(orden);
    const apl = vivos.filter((x) => x.p.apl).sort(orden);
    const cerrados = todos.length - vivos.length;
    const n = {};
    r.forEach((x) => {
      n[x.urg] = (n[x.urg] ?? 0) + 1;
    });
    const fh = (/* @__PURE__ */ new Date()).toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" });
    $("fechahoy").textContent = fh.charAt(0).toUpperCase() + fh.slice(1);
    $("leg").innerHTML = NIVELES.map((k) => `<div class="kpi" ${sev(k)}><b>${n[k] ?? 0}</b><span>${ETIQUETAS[k]}</span></div>`).join("");
    const fuera = [...new Set(vivos.filter((x) => x.p.cerr).map((x) => x.p.ubi))];
    $("leg2").innerHTML = `<span>Habitaciones cerradas <b>${fuera.length}</b></span><span>Empresa externa <b>${vivos.filter((x) => x.p.ext).length}</b></span><span>Aplazadas a invierno <b>${apl.length}</b></span><span>Sin operario <b>${r.filter((x) => !x.p.op).length}</b></span><span>Cerrados <b>${cerrados}</b></span>`;
    $("fuera").textContent = fuera.length ? "Fuera de servicio: " + fuera.join(", ") : "";
    const f = r[0];
    $("first").innerHTML = f ? `<div class="first" ${sev(f.urg)}><div class="prio">Hacer primero</div>
    <div class="meta"><span class="tag sev">${ETIQUETAS[f.urg]}</span><span class="tag">${esc(f.cat)}</span>${insignias(f.p)}<span class="eyebrow">${esc(f.p.ubi)} \xB7 desde ${fmt(f.p.fecha)}</span></div>
    <h2>${esc(f.p.desc)}</h2><p class="why">${esc(f.mot)}${f.vez > 1 ? ` \xB7 ${ord(f.vez)} vez en este sitio` : ""}${f.p.op ? ` \xB7 Gestiona: ${esc(f.p.op)}` : ""}</p>
    <div class="acc" style="max-width:none;justify-content:flex-start">${botonesHtml(f.p)}</div>${editorHtml(f.p)}${iaHtml(f.p)}</div>` : "";
    $("reps").innerHTML = reps.length ? reps.map((x) => `<div class="rep" ${sev(urgenciaDeReincidencia(x))}><div class="n">\xD7${x.veces}<small>veces</small></div>
     <div><div class="t">${esc(x.ubi)} \xB7 ${esc(x.cat)}</div>
     <div class="d">Volvi\xF3 tras cerrarse: ${x.reab} ${x.reab === 1 ? "vez" : "veces"}</div>
     <div class="v">${valoracion(x)}</div>
     <div class="fechas">${x.items.map((i) => `<div>${historia(i)}</div>`).join("")}</div></div></div>`).join("") : `<p class="vacio">Todav\xEDa no hay aver\xEDas repetidas.</p>`;
    const cats = [...new Set(r.map((x) => x.cat))].sort();
    const ops = [...new Set(partes.map((p) => p.op).filter(Boolean))].sort();
    if (filtro.c !== "todas" && !cats.includes(filtro.c)) filtro.c = "todas";
    if (!["todos", "__sin"].includes(filtro.o) && !ops.includes(filtro.o)) filtro.o = "todos";
    $("fcat").innerHTML = `<option value="todas">Todas las categor\xEDas</option>` + cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
    $("fcat").value = filtro.c;
    $("fop").innerHTML = `<option value="todos">Todos los operarios</option><option value="__sin">Sin asignar</option>` + ops.map((o) => `<option value="${esc(o)}">${esc(o)}</option>`).join("");
    $("fop").value = filtro.o;
    $("fver").value = filtro.v;
    document.querySelectorAll("#fu button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.u === filtro.u)));
    $("ops").innerHTML = ops.map((o) => `<option value="${esc(o)}">`).join("");
    const pasa = (x) => (filtro.u === "todas" || x.urg === filtro.u) && (filtro.c === "todas" || x.cat === filtro.c) && (filtro.o === "todos" || (filtro.o === "__sin" ? !x.p.op : x.p.op === filtro.o)) && (filtro.v === "todos" || filtro.v === "cerr" && x.p.cerr || filtro.v === "ext" && x.p.ext);
    const activo = filtro.u !== "todas" || filtro.c !== "todas" || filtro.o !== "todos" || filtro.v !== "todos";
    let html;
    if (activo) {
      const vis = r.filter(pasa);
      html = `<div class="sep">${vis.length} ${vis.length === 1 ? "parte" : "partes"} con este filtro</div>` + (vis.length ? vis.map(filaHtml).join("") : `<div class="sep">Ning\xFAn parte coincide</div>`);
    } else {
      const resto = r.slice(1);
      html = (resto.length ? `<div class="sep">Siguientes en el plan</div>` : `<div class="sep">No quedan partes abiertos</div>`) + resto.slice(0, 4).map(filaHtml).join("") + (resto.length > 4 ? `<div class="sep">Resto de partes</div>` + resto.slice(4).map(filaHtml).join("") : "");
    }
    $("lista").innerHTML = html;
    $("secapl").hidden = !apl.length;
    $("n-partes").textContent = r.length ? String(r.length) : "";
    $("n-rep").textContent = reps.length ? String(reps.length) : "";
    $("ver-partes").textContent = r.length > 1 ? `Ver los ${r.length - 1} partes siguientes` : "Ver todos los partes";
    $("apl").innerHTML = apl.map(filaHtml).join("");
    const dep = $("dep");
    if (!dep.options.length) dep.innerHTML = opciones(DEPARTAMENTOS, "", "Departamento");
    pintarEstado();
  }
  function irA(t) {
    pestana = t;
    for (const id of ["hoy", "partes", "repiten", "ajustes"]) $("p-" + id).hidden = id !== t;
    document.querySelectorAll("#tabs button").forEach((b) => {
      if (b.dataset.t === t) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    });
    $("fab").hidden = t === "ajustes" || !$("f").hidden;
    window.scrollTo(0, 0);
  }
  function hoja(abrir) {
    $("f").hidden = !abrir;
    $("fab").hidden = abrir || pestana === "ajustes";
    if (abrir) $("desc").focus();
  }
  async function refrescar() {
    await cargar();
    pintar();
  }
  async function accion(e) {
    const d = e.target.dataset;
    if (d.ge) {
      editando = editando === d.ge ? null : d.ge;
      pintar();
      return;
    }
    if (d.ia) {
      await pedirAyuda(d.ia);
      return;
    }
    if (d.fin) {
      editando = null;
      pintar();
      return;
    }
    if (d.ok) {
      const p = partes.find((x) => x.id === d.ok);
      if (p) await cambiar(p.id, { estado: "cerrado", cierre: hoy() < p.fecha ? p.fecha : hoy(), cerr: false, apl: false });
      await refrescar();
      return;
    }
    if (d.re) {
      await cambiar(d.re, { apl: false });
      await refrescar();
      return;
    }
    if (d.id && puedeBorrar()) {
      if (editando === d.id) editando = null;
      await cambiar(d.id, { del: true });
      await refrescar();
      return;
    }
    const el = e.target;
    const fila = el.closest("[data-row]");
    if (fila && !el.closest("button,input,select,label,.ed,.ia")) {
      const id = fila.dataset.row;
      expandida = expandida === id ? null : id;
      pintar();
    }
  }
  async function editar(e) {
    const el = e.target;
    const campo = el.dataset.f;
    const pid = el.closest(".ed")?.dataset.pid;
    if (!campo || !pid) return;
    const valor = el instanceof HTMLInputElement && el.type === "checkbox" ? el.checked : el.value.trim();
    await cambiar(pid, { [campo]: valor });
    if (el instanceof HTMLInputElement && el.type === "text") {
      await cargar();
      pintarEstado();
      return;
    }
    await refrescar();
  }
  async function anadir(e) {
    e.preventDefault();
    const v = (id) => $(id).value.trim();
    if (!v("desc")) {
      $("desc").focus();
      return;
    }
    const p = crearParte({
      desc: v("desc"),
      ubi: v("ubi") || "Sin ubicaci\xF3n",
      fecha: v("fec") || hoy(),
      ocu: $("ocu").checked,
      por: v("per"),
      dep: $("dep").value,
      op: v("op")
    }, Date.now());
    await almacen.guardar(p);
    await almacen.marcarSucio(p.id);
    for (const id of ["ubi", "desc", "per", "op"]) $(id).value = "";
    $("dep").value = "";
    $("ocu").checked = false;
    $("fec").value = hoy();
    hoja(false);
    programarSync();
    await refrescar();
  }
  async function cargarEjemplo() {
    for (const p of partesDeEjemplo()) {
      const actual = await almacen.obtener(p.id);
      if (!actual) {
        await almacen.guardar(p);
        await almacen.marcarSucio(p.id);
      }
    }
    programarSync();
    await refrescar();
  }
  var fechaHora = (ts) => new Date(ts * 1e3).toLocaleString("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  function pintarAjustes() {
    const dentro = !!config.token;
    $("form-login").hidden = dentro;
    $("sesion-ok").hidden = !dentro;
    $("sesion-info").textContent = dentro ? `Sesi\xF3n iniciada: ${config.usuario} (${config.rol})` : "La app guarda todo en este m\xF3vil. Para compartir los partes con otros m\xF3viles, entra con tu usuario.";
    $("admin").hidden = !(dentro && config.rol === "responsable");
    if (!$("admin").hidden) void cargarAdmin();
  }
  function mensajeLogin(texto) {
    $("login-msg").textContent = texto;
  }
  async function hacerEntrada() {
    const usuario = $("srv-user").value.trim();
    const clave = $("srv-pass").value;
    const url = $("srv-url").value.trim();
    if (!usuario || !clave) {
      mensajeLogin("Escribe usuario y contrase\xF1a");
      return;
    }
    mensajeLogin("Entrando\u2026");
    try {
      const s = await entrar(url, usuario, clave);
      config = { url, ...s };
      guardarConfig();
      $("srv-pass").value = "";
      mensajeLogin("");
      errorSync = "";
      pintarAjustes();
      void sincronizarAhora();
    } catch (e) {
      $("srv-pass").value = "";
      mensajeLogin(e instanceof TypeError ? "No se puede conectar con el servidor" : e instanceof Error ? e.message : "No se pudo entrar");
    }
  }
  async function hacerSalida() {
    await salir(config);
    config = { url: config.url, token: "", usuario: "", rol: "" };
    guardarConfig();
    errorSync = "";
    pintarAjustes();
    await refrescar();
  }
  async function cargarAdmin() {
    try {
      const [us, reg] = await Promise.all([
        llamar(config, "/api/usuarios"),
        llamar(config, "/api/registro?limite=40")
      ]);
      $("lista-usuarios").innerHTML = us.map((u) => `<div class="fila-u"><span>${esc(u.nombre)} \xB7 ${esc(u.rol)}${u.activo ? "" : " \xB7 desactivado"}</span>` + (u.nombre.toLowerCase() === config.usuario.toLowerCase() ? "" : `<button type="button" class="ghost" data-estado="${esc(u.nombre)}" data-activo="${u.activo ? "0" : "1"}">${u.activo ? "Desactivar" : "Activar"}</button>`) + `</div>`).join("");
      $("lista-registro").innerHTML = reg.map((r) => `<div class="fila-r"><b>${esc(fechaHora(r.ts))}</b> ${esc(r.usuario)} \xB7 ${esc(r.accion)}${r.detalle ? " \xB7 " + esc(r.detalle) : ""}</div>`).join("") || "Sin actividad todav\xEDa";
    } catch (e) {
      if (e instanceof ErrorSesion) {
        errorSync = e.message;
        config = { ...config, token: "", rol: "" };
        guardarConfig();
        pintarAjustes();
        pintarEstado();
        return;
      }
      $("admin-msg").textContent = e instanceof Error ? e.message : "No se pudo cargar";
    }
  }
  async function crearUsuario() {
    const usuario = $("nu-nombre").value.trim();
    const clave = $("nu-clave").value;
    const rol = $("nu-rol").value;
    $("admin-msg").textContent = "";
    try {
      await llamar(config, "/api/usuarios", { usuario, clave, rol });
      $("nu-nombre").value = "";
      $("nu-clave").value = "";
      $("admin-msg").textContent = "Usuario creado. D\xEDselo en persona, no por mensaje.";
      await cargarAdmin();
    } catch (e) {
      $("admin-msg").textContent = e instanceof Error ? e.message : "No se pudo crear";
    }
  }
  async function cambiarEstadoUsuario(e) {
    const d = e.target.dataset;
    if (!d.estado) return;
    try {
      await llamar(config, `/api/usuarios/${encodeURIComponent(d.estado)}/estado`, { activo: d.activo === "1" });
      await cargarAdmin();
    } catch (err) {
      $("admin-msg").textContent = err instanceof Error ? err.message : "No se pudo cambiar";
    }
  }
  var confirmando;
  async function vaciar() {
    const b = $("vaciar");
    if (confirmando === void 0) {
      b.textContent = "\xBFSeguro? Pulsa otra vez";
      confirmando = window.setTimeout(() => {
        confirmando = void 0;
        b.textContent = "Vaciar datos de este m\xF3vil";
      }, 4e3);
      return;
    }
    window.clearTimeout(confirmando);
    confirmando = void 0;
    b.textContent = "Vaciar datos de este m\xF3vil";
    await almacen.vaciar();
    editando = null;
    await refrescar();
  }
  async function iniciar(a, esPersistente) {
    almacen = a;
    persistente = esPersistente;
    await cargar();
    const primeraVez = await almacen.meta("iniciado") !== true;
    if (primeraVez) {
      await almacen.fijarMeta("iniciado", true);
      await cargarEjemplo();
    }
    $("fec").value = hoy();
    $("srv-url").value = config.url;
    pintarAjustes();
    pintar();
    $("f").addEventListener("submit", (e) => void anadir(e));
    $("reset").addEventListener("click", () => {
      filtro = { ...FILTRO_INICIAL };
      pintar();
    });
    $("fu").addEventListener("click", (e) => {
      const u = e.target.dataset.u;
      if (u) {
        filtro.u = u;
        pintar();
      }
    });
    $("fcat").addEventListener("change", (e) => {
      filtro.c = e.target.value;
      pintar();
    });
    $("fop").addEventListener("change", (e) => {
      filtro.o = e.target.value;
      pintar();
    });
    $("fver").addEventListener("change", (e) => {
      filtro.v = e.target.value;
      pintar();
    });
    $("tabs").addEventListener("click", (e) => {
      const t = e.target.closest("[data-t]")?.dataset.t;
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
    $("srv-pass").addEventListener("keydown", (e) => {
      if (e.key === "Enter") void hacerEntrada();
    });
    $("salir").addEventListener("click", () => void hacerSalida());
    $("admin").addEventListener("toggle", () => {
      if ($("admin").open) void cargarAdmin();
    });
    $("crear-usuario").addEventListener("click", () => void crearUsuario());
    $("lista-usuarios").addEventListener("click", (e) => void cambiarEstadoUsuario(e));
    $("ejemplo").addEventListener("click", () => void cargarEjemplo());
    $("vaciar").addEventListener("click", () => void vaciar());
    window.addEventListener("online", () => {
      pintarEstado();
      programarSync();
    });
    window.addEventListener("offline", pintarEstado);
    window.setInterval(() => {
      if (puedeSincronizar()) void sincronizarAhora();
    }, 6e4);
    if (puedeSincronizar()) void sincronizarAhora();
  }

  // src/main.ts
  async function arrancar() {
    const { almacen: almacen2, persistente: persistente2 } = await abrirAlmacen();
    await iniciar(almacen2, persistente2);
    if ("serviceWorker" in navigator) {
      try {
        await navigator.serviceWorker.register("sw.js");
      } catch {
      }
    }
  }
  void arrancar();
})();
