const endpoint = "/api/product/print-templates";
const legacyList = "smartspace_print_templates_v1";
const legacySelection = "smartspace_selected_print_template_v1";
let session = null;
const demoPage = () => /^\/demo(?:\/|$)/.test(window.location.pathname);

function readLocal(key) {
  try { return window.localStorage.getItem(key); } catch { return null; }
}
function writeLocal(key, value) {
  try { window.localStorage.setItem(key, value); } catch {}
}
function legacyTemplates(normalize) {
  try { return JSON.parse(readLocal(legacyList) || "[]").map(normalize).filter(Boolean); }
  catch { return []; }
}
export function legacyPrintTemplatesAvailable() {
  const owner = readLocal("warehouse_legacy_templates_owner");
  if (owner) return false;
  try { return JSON.parse(readLocal(legacyList) || "[]").length > 0; } catch { return false; }
}
export function keepUnassignedTemplatesLocal() {
  if (legacyPrintTemplatesAvailable()) writeLocal("warehouse_legacy_templates_unassigned", "1");
}
export function clearPrintAccount() {
  session?.cancel.abort();
  session = null;
}
async function request(scope, options = {}) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (scope.cancel.signal.aborted) controller.abort();
  scope.cancel.signal.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(cancel, options.method === "PUT" ? 8000 : 5000);
  try {
    const reply = await fetch(endpoint, {
      ...options, credentials: "same-origin", cache: "no-store",
      headers: { Authorization: `Bearer ${scope.token}`, ...options.headers },
      signal: controller.signal,
    });
    return { ok: reply.ok, status: reply.status, data: await reply.json().catch(() => null) };
  } finally {
    clearTimeout(timer);
    scope.cancel.signal.removeEventListener("abort", cancel);
  }
}
async function readAccount(scope) {
  try {
    const reply = await request(scope);
    if (!reply.ok) throw new Error("Не удалось загрузить шаблоны аккаунта.");
    const state = reply.data;
    if (state?.accountKey !== scope.key || !Number.isSafeInteger(state.revision) || !Array.isArray(state.templates)) throw new Error("Неверный ответ");
    scope.confirmed = state;
    return true;
  } catch {
    return false;
  }
}
export async function activatePrintAccount(user, token, restored = false) {
  clearPrintAccount();
  const id = Number(user?.id ?? user?.sub);
  if (!id || !token) return;
  const scope = {
    key: `${id}:${Number(user.companyId ?? 0)}`, token, cancel: new AbortController(),
    confirmed: null, display: null, fallback: null, pending: Promise.resolve(),
  };
  session = scope;
  await readAccount(scope);
  if (session !== scope || !scope.confirmed || demoPage()) return;
  if (restored && !readLocal("warehouse_legacy_templates_unassigned") && legacyPrintTemplatesAvailable() && !scope.confirmed.templates.length) {
    const { normalizePrintTemplate } = await import("./printTemplates");
    if (session === scope) await importAccountTemplates([], normalizePrintTemplate);
  }
}
export function hasPrintAccount() { return Boolean(session) && !demoPage(); }
export function loadAccountTemplates(normalize, createDefault) {
  if (demoPage()) {
    try {
      const templates = JSON.parse(readLocal("smartspace_demo_print_templates_v1") || "[]").map(normalize).filter(Boolean);
      return templates.length ? templates : [createDefault()];
    } catch { return [createDefault()]; }
  }
  const scope = session;
  const templates = (scope?.display ?? scope?.confirmed)?.templates ?? [];
  if (templates.length) return templates.map(normalize).filter(Boolean);
  if (!scope) return [createDefault()];
  scope.fallback ??= [createDefault()];
  return scope.fallback;
}
export function selectedAccountTemplateId() {
  if (demoPage()) return readLocal("smartspace_demo_selected_print_template_v1") || "";
  return (session?.display ?? session?.confirmed)?.selectedId || "";
}
export function saveAccountTemplates(templates, selectedId, normalize) {
  const clean = templates.map(normalize).filter(Boolean);
  const selected = clean.some(row => row.id === selectedId) ? selectedId : clean[0]?.id;
  if (!selected) return Promise.reject(new Error("Добавьте хотя бы один шаблон."));
  if (demoPage()) {
    writeLocal("smartspace_demo_print_templates_v1", JSON.stringify(clean));
    writeLocal("smartspace_demo_selected_print_template_v1", selected);
    return Promise.resolve();
  }
  const scope = session;
  if (!scope?.confirmed) return Promise.reject(new Error("Шаблоны аккаунта не загружены. Повторите загрузку."));
  const desired = { templates: clean, selectedId: selected };
  scope.display = desired;
  const previous = scope.pending.catch(() => {});
  const next = previous.then(async () => {
    if (session !== scope) throw new Error("Аккаунт изменился.");
    const current = scope.confirmed;
    if (JSON.stringify(desired.templates) === JSON.stringify(current.templates) && selected === current.selectedId) return;
    try {
      const reply = await request(scope, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountKey: scope.key, revision: current.revision, ...desired }),
      });
      if (reply.status === 409) throw new Error("Шаблоны изменились в другом окне. Загрузите сохранённые шаблоны, прежде чем продолжить.");
      if (!reply.ok) throw new Error(reply.data?.error || "Не удалось сохранить шаблоны.");
      scope.confirmed = reply.data;
    } finally {
      if (scope.display === desired) scope.display = null;
    }
  });
  scope.pending = next;
  return next;
}
export async function importAccountTemplates(current, normalize) {
  if (!session || !legacyPrintTemplatesAvailable()) throw new Error("Нет доступных шаблонов.");
  const key = session.key;
  const old = legacyTemplates(normalize);
  if (!old.length) throw new Error("В этом профиле нет шаблонов для переноса.");
  const merged = [...current];
  const equivalent = (a, b) => JSON.stringify({ ...a, id: "", elements: a.elements.map(e=>({...e,id:""})) }) ===
    JSON.stringify({ ...b, id: "", elements: b.elements.map(e=>({...e,id:""})) });
  const selectedLegacy = readLocal(legacySelection);
  let selected = selectedAccountTemplateId();
  for (const template of old) {
    let entry = merged.find(row => equivalent(row, template));
    if (!entry) {
      entry = merged.some(row => row.id === template.id)
        ? { ...template, id: `template_${Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join("")}` }
        : template;
      merged.push(entry);
    }
    if (template.id === selectedLegacy) selected = entry.id;
  }
  selected ||= merged[0]?.id;
  await saveAccountTemplates(merged, selected, normalize);
  if (session?.key !== key) throw new Error("Аккаунт изменился");
  writeLocal("warehouse_legacy_templates_owner", key);
  return { templates: merged, selectedId: selected };
}
