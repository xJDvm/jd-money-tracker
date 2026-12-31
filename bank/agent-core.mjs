// Une las órdenes de la app con el banco. No conoce la web del banco: eso lo hace el `driver`.
//   driver.session()                 → ¿hay una sesión abierta por el dueño?
//   driver.open()                    → inicia sesión (opcional); solo se llama si hay algo pendiente
//   driver.find(query)               → [{name, bank_code?, id_number?, phone?, key}] de los frecuentes del banco
//   driver.read()                    → {last4, available_minor, total_minor, balanced, movements} of the account in Bs
//   driver.pay(job, {code, submit})  → {reference, receipt?, image?}. DEBE llamar a submit() justo antes de confirmar en el banco;
//                                      submit(false) si el banco deja claro que aún falta un paso para pagar.
//                                      code() espera el código SMS que dicta el dueño.

export function makeApi(base, token) {
  const root = new URL(base);
  if (root.protocol !== "https:" && !["localhost", "127.0.0.1", "host.docker.internal"].includes(root.hostname)) throw new Error("APP_URL debe usar https");
  return async (path, body) => {
    const r = await fetch(new URL(`/api/agent/${path}`, root), {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok || !data.ok) throw Object.assign(new Error(data.error ?? `HTTP ${r.status}`), { status: r.status });
    return data;
  };
}

/** Avisa una sola vez si pasa demasiado sin una vuelta nueva. Cuenta latidos y no la hora: dormir el equipo no suma. */
export function watchdog({ limit, onStuck, every = 5000 }) {
  let beats = 0;
  const t = setInterval(() => { if (++beats * every > limit()) { clearInterval(t); onStuck(); } }, every);
  return () => { beats = 0; };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Una vuelta: latido y, si hay, una tarea. Devuelve el tipo de tarea hecha o null. */
export async function step(api, driver, { pollMs = 2000 } = {}) {
  const reason = (e) => String(e.message).split("\n")[0].slice(0, 200);
  let { job, pending, read } = await api("next", { session: await driver.session().catch(() => false) });
  if (pending && driver.open) {
    try { await driver.open(); } catch (e) {
      if (read) await api("statement", { error: reason(e) }).catch(() => {}); // so the app can say why there is no balance
      throw e;
    }
    ({ job } = await api("next", { session: await driver.session() }));
  }
  if (!job) return null;
  if (job.type === "buscar") {
    await api(`orders/${job.id}/found`, { matches: await driver.find(job.query) });
    return job.type;
  }
  if (job.type === "leer") {
    let data;
    try { data = await driver.read(); } catch (e) { data = { error: reason(e) }; }
    await api("statement", data.error ? data : {
      last4: data.last4, available_minor: data.available_minor, total_minor: data.total_minor, balanced: data.balanced,
      movements: data.movements.slice(0, 500),
    }).catch(async (e) => { if (e.status === 400) await api("statement", { error: reason(e) }); else throw e; }); // a rejected read would be repeated
    return job.type;
  }
  if (job.type !== "pagar") return null;

  // La app da la orden por vencida a los 3 min (2 tras el código): pasado un margen menor, ya no se confirma nada.
  let submitted = false, result, image = null, until = Date.now() + 150_000;
  const code = async () => {
    for (;;) {
      const { code: c } = await api(`orders/${job.id}/otp`, { claim: job.claim }); // la app corta la espera con un error
      if (c) { until = Date.now() + 90_000; return c; }
      await sleep(pollMs);
    }
  };
  try {
    const done = await driver.pay(job, { code, submit: (v = true) => { if (v && Date.now() > until) throw new Error("El banco tardó demasiado"); submitted = v; } });
    result = { status: "pagado", reference: done.reference ?? null, receipt: done.receipt ?? null };
    image = done.image ?? null;
  } catch (e) {
    // Antes de confirmar: seguro que no se pagó. Después: no se sabe, y nunca se reintenta.
    result = submitted ? { status: "por_verificar", detail: `${e.notice ? `El banco respondió: ${String(e.notice).slice(0, 120)}.` : "El banco no mostró el resultado."} Revisa tu cuenta.` }
      : { status: "fallido", detail: `No se envió: ${String(e.message).split("\n")[0].slice(0, 150)}` };
  }
  const send = async (path, body) => {
    for (let i = 0; ; i++) {
      try { return await api(`orders/${job.id}/${path}`, { claim: job.claim, ...body }); }
      catch (e) { if (i >= 4 || (e.status >= 400 && e.status < 500)) return null; await sleep(pollMs); }
    }
  };
  // La captura va aparte: si falla, el pago queda registrado igual.
  if (await send("result", result) && image) await send("receipt", { image });
  return job.type;
}
