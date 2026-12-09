// JSON compatível com o Forja do PC (Python):
// - impressões digitais: mesmo texto que json.dumps(sort_keys=True, ensure_ascii=False, separators=(",", ":"))
//   produz no PC, inclusive números REAL sempre como float do Python (80 -> "80.0", 0.00001 -> "1e-05");
// - leitura estrita: campo repetido, número não finito, caractere de controle ou aninhamento excessivo rejeitam o
//   arquivo inteiro (como json.loads com object_pairs_hook no PC).

export class JsonError extends Error {}

const REAL = /REAL|FLOA|DOUB|NUMERIC/;
export const isReal = (kind) => REAL.test(kind || "");
export const isInt = (kind) => /INT/.test(kind || "");
export const isBlob = (kind) => /BLOB/.test(kind || "");

// repr(float) do Python: dígitos mais curtos (os mesmos do JavaScript) com as regras de notação do Python.
export function pyFloat(x) {
  if (!Number.isFinite(x)) throw new JsonError("número não finito");
  if (x === 0) return Object.is(x, -0) ? "-0.0" : "0.0";
  const [mantissa, expText] = x.toExponential().split("e");
  const exp = Number(expText);
  const negative = mantissa.startsWith("-");
  const digits = mantissa.replace("-", "").replace(".", "");
  let out;
  if (exp >= -5 + 1 && exp < 16) {
    const point = exp + 1;
    if (point <= 0) out = "0." + "0".repeat(-point) + digits;
    else if (point >= digits.length) out = digits + "0".repeat(point - digits.length) + ".0";
    else out = digits.slice(0, point) + "." + digits.slice(point);
  } else {
    out = digits[0] + (digits.length > 1 ? "." + digits.slice(1) : "") + "e" + (exp < 0 ? "-" : "+")
      + String(Math.abs(exp)).padStart(2, "0");
  }
  return negative ? "-" + out : out;
}

// Valor de uma coluna no texto do Python. kind = tipo declarado da coluna no SQLite do PC.
export function pyValue(value, kind) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new JsonError("número não finito");
    if (isReal(kind)) return pyFloat(value);
    if (Number.isInteger(value)) return String(value);
    return pyFloat(value);
  }
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (Array.isArray(value)) return "[" + value.map((v) => pyValue(v)).join(",") + "]";
  return pyObject(value);
}

// Objeto com chaves ordenadas (sort_keys=True); kinds: {coluna: tipo} quando é um registro de tabela.
export function pyObject(obj, kinds = null, skip = null) {
  const keys = Object.keys(obj).filter((k) => !skip || !skip.has(k)).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + pyValue(obj[k], kinds ? kinds[k] : undefined)).join(",") + "}";
}

// ------------------------------------------------------------------------------------------ leitura estrita
export function strictParse(text, maxDepth = 100) {
  let i = 0;
  const n = text.length;
  const fail = (msg) => { throw new JsonError(msg); };
  const ws = () => {
    while (i < n) {
      const c = text.charCodeAt(i);
      if (c === 32 || c === 10 || c === 13 || c === 9) i++;
      else break;
    }
  };
  const NUM = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
  function str() {
    i++; // aspas
    let out = "";
    let start = i;
    for (;;) {
      if (i >= n) fail("texto sem fim");
      const c = text.charCodeAt(i);
      if (c === 34) { out += text.slice(start, i); i++; return out; }
      if (c < 32) fail("caractere de controle em texto");
      if (c === 92) {
        out += text.slice(start, i);
        const e = text[i + 1];
        const map = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };
        if (e in map) { out += map[e]; i += 2; }
        else if (e === "u") {
          const hex = text.slice(i + 2, i + 6);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail("escape inválido");
          out += String.fromCharCode(parseInt(hex, 16));
          i += 6;
        } else fail("escape inválido");
        start = i;
      } else i++;
    }
  }
  function value(depth) {
    if (depth > maxDepth) fail("aninhamento excessivo");
    ws();
    const c = text[i];
    if (c === "{") {
      i++;
      const obj = Object.create(null);
      ws();
      if (text[i] === "}") { i++; return Object.assign({}, obj); }
      for (;;) {
        ws();
        if (text[i] !== '"') fail("chave esperada");
        const key = str();
        if (key in obj) fail("campo repetido");
        ws();
        if (text[i] !== ":") fail("dois-pontos esperado");
        i++;
        obj[key] = value(depth + 1);
        ws();
        if (text[i] === ",") { i++; continue; }
        if (text[i] === "}") { i++; break; }
        fail("vírgula ou fim de objeto esperado");
      }
      const out = {};
      for (const k of Object.keys(obj)) {
        if (k === "__proto__") Object.defineProperty(out, k, { value: obj[k], enumerable: true, writable: true });
        else out[k] = obj[k];
      }
      return out;
    }
    if (c === "[") {
      i++;
      const arr = [];
      ws();
      if (text[i] === "]") { i++; return arr; }
      for (;;) {
        arr.push(value(depth + 1));
        ws();
        if (text[i] === ",") { i++; continue; }
        if (text[i] === "]") { i++; return arr; }
        fail("vírgula ou fim de lista esperado");
      }
    }
    if (c === '"') return str();
    if (text.startsWith("true", i)) { i += 4; return true; }
    if (text.startsWith("false", i)) { i += 5; return false; }
    if (text.startsWith("null", i)) { i += 4; return null; }
    NUM.lastIndex = i;
    const m = NUM.exec(text);
    if (!m) fail("valor inválido");
    i += m[0].length;
    const num = Number(m[0]);
    if (!Number.isFinite(num)) fail("número não finito");
    if (!/[.eE]/.test(m[0]) && !Number.isSafeInteger(num)) fail("número inteiro grande demais");
    return num;
  }
  if (text.charCodeAt(0) === 0xfeff) fail("BOM não permitido");
  const result = value(0);
  ws();
  if (i !== n) fail("conteúdo depois do fim do JSON");
  return result;
}
