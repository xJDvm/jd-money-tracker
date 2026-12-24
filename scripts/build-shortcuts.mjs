// Genera los Atajos de Siri listos para importar en personal/siri/ (solo macOS). No llevan tu dirección ni tu token:
// el iPhone o el Mac te los pide al importarlos.  Uso: npm run siri:atajos
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

const OUT = new URL("../personal/siri/", import.meta.url).pathname;
const ref = (from, name) => ({ OutputUUID: from, OutputName: name, Type: "ActionOutput" });
const attach = (r) => ({ Value: r, WFSerializationType: "WFTextTokenAttachment" });
/** Texto con variables: mix("Bearer ", token) */
function mix(...parts) {
  let string = "";
  const attachmentsByRange = {};
  for (const p of parts) { if (typeof p === "string") string += p; else { attachmentsByRange[`{${string.length}, 1}`] = p; string += "\uFFFC"; } }
  return { Value: { string, attachmentsByRange }, WFSerializationType: "WFTextTokenString" };
}
const dict = (o) => ({ Value: { WFDictionaryFieldValueItems: Object.entries(o).map(([k, v]) => ({ WFItemType: 0, WFKey: mix(k), WFValue: v })) }, WFSerializationType: "WFDictionaryFieldValue" });

function shortcut({ path, openUrl }) {
  const actions = [];
  const add = (id, params = {}, name) => { const UUID = randomUUID().toUpperCase(); actions.push({ WFWorkflowActionIdentifier: `is.workflow.actions.${id}`, WFWorkflowActionParameters: { UUID, ...params } }); return ref(UUID, name); };
  const when = (value, yes, no) => {
    const GroupingIdentifier = randomUUID().toUpperCase(), mode = (WFControlFlowMode, more = {}) => add("conditional", { GroupingIdentifier, WFControlFlowMode, ...more });
    mode(0, { WFInput: { Type: "Variable", Variable: attach(value) }, WFCondition: 100 }); // 100 = "tiene algún valor"
    yes(); if (no) { mode(1); no(); } mode(2);
  };
  const base = add("gettext", { WFTextActionText: "https://" }, "Texto"), token = add("gettext", { WFTextActionText: "" }, "Texto");
  const said = add("dictatetext", {}, "Texto dictado");
  const res = add("downloadurl", {
    WFURL: mix(base, path), WFHTTPMethod: "POST", ShowHeaders: true, WFHTTPHeaders: dict({ Authorization: mix("Bearer ", token) }),
    WFHTTPBodyType: "JSON", WFJSONValues: dict({ text: mix(said) }),
  }, "Contenido de la URL");
  const get = (key) => add("getvalueforkey", { WFInput: attach(res), WFDictionaryKey: key }, "Valor del diccionario");
  const say = (v) => add("speaktext", { WFText: mix(v), WFSpeakTextWait: true });
  const error = get("error");
  when(error, () => say(error), () => {
    say(get("message"));
    if (openUrl) { const url = get("url"); when(url, () => add("openurl", { WFInput: attach(url) })); }
  });
  const ask = (ActionIndex, Text, DefaultValue) => ({ ActionIndex, Category: "Parameter", ParameterKey: "WFTextActionText", Text, DefaultValue });
  return {
    WFWorkflowClientVersion: "2607.0.2", WFWorkflowMinimumClientVersion: 900, WFWorkflowMinimumClientVersionString: "900", WFWorkflowHasShortcutInputVariables: false,
    WFWorkflowIcon: { WFWorkflowIconStartColor: 4251333119, WFWorkflowIconGlyphNumber: 59511 }, WFWorkflowInputContentItemClasses: [], WFWorkflowTypes: [],
    WFWorkflowImportQuestions: [ask(0, "Dirección de tu app, sin / al final", "https://"), ask(1, "Tu CAPTURE_TOKEN", "")], WFWorkflowActions: actions,
  };
}

mkdirSync(OUT, { recursive: true });
for (const [name, opts] of Object.entries({ "Pago móvil": { path: "/api/pay/orders", openUrl: true }, "Código del banco": { path: "/api/pay/otp" } })) {
  const raw = `${OUT}.${name}.shortcut`, file = `${OUT}${name}.shortcut`;
  writeFileSync(raw, JSON.stringify(shortcut(opts)));
  execFileSync("plutil", ["-convert", "binary1", raw]);
  execFileSync("shortcuts", ["sign", "--mode", "anyone", "--input", raw, "--output", file], { stdio: ["ignore", "ignore", "pipe"] });
  rmSync(raw);
  console.log(`✓ ${file}`);
}
