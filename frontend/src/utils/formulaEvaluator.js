/**
 * Lightweight, safe client-side Excel formula preview evaluator (zero eval()).
 * Supports SUM, AVERAGE, MIN, MAX, COUNT, COUNTA, SUMIF, SUMIFS, COUNTIF, COUNTIFS, AVERAGEIF.
 */

export function indexToColumnLetter(index) {
  let num = index + 1;
  let letters = "";
  while (num > 0) {
    const rem = (num - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    num = Math.floor((num - 1) / 26);
  }
  return letters;
}

export function columnLetterToIndex(letters) {
  const clean = letters.replace(/\$/g, "").toUpperCase();
  let result = 0;
  for (let i = 0; i < clean.length; i += 1) {
    result = result * 26 + (clean.charCodeAt(i) - 64);
  }
  return result - 1;
}

function splitFormulaArgs(argString) {
  const args = [];
  let current = "";
  let inQuotes = false;
  let depth = 0;

  for (let i = 0; i < argString.length; i += 1) {
    const ch = argString[i];
    if (ch === '"' && argString[i - 1] !== "\\") {
      inQuotes = !inQuotes;
      current += ch;
    } else if (!inQuotes && ch === "(") {
      depth += 1;
      current += ch;
    } else if (!inQuotes && ch === ")") {
      depth -= 1;
      current += ch;
    } else if (!inQuotes && ch === "," && depth === 0) {
      args.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim() !== "") {
    args.push(current.trim());
  }
  return args;
}

function resolveRangeValues(rangeToken, columns, rows) {
  const cleaned = rangeToken.replace(/^\s*[^!]+!/, "").replace(/\$/g, "").trim();

  // Handle full column range e.g. E:E or range e.g. E2:E26
  const rangeMatch = cleaned.match(/^([A-Z]+)(\d*):([A-Z]+)(\d*)$/i);
  if (rangeMatch) {
    const startCol = columnLetterToIndex(rangeMatch[1]);
    const endCol = columnLetterToIndex(rangeMatch[3]);
    const startRow = rangeMatch[2] ? Math.max(0, parseInt(rangeMatch[2], 10) - 2) : 0;
    const endRow = rangeMatch[4]
      ? Math.min(rows.length - 1, parseInt(rangeMatch[4], 10) - 2)
      : rows.length - 1;

    const values = [];
    for (let r = startRow; r <= endRow; r += 1) {
      for (let c = startCol; c <= endCol; c += 1) {
        const colName = columns[c];
        values.push(colName !== undefined ? rows[r]?.[colName] : null);
      }
    }
    return values;
  }

  // Handle single cell e.g. E2
  const cellMatch = cleaned.match(/^([A-Z]+)(\d+)$/i);
  if (cellMatch) {
    const colIdx = columnLetterToIndex(cellMatch[1]);
    const rowIdx = parseInt(cellMatch[2], 10) - 2;
    const colName = columns[colIdx];
    if (colName !== undefined && rowIdx >= 0 && rowIdx < rows.length) {
      return [rows[rowIdx]?.[colName]];
    }
  }

  return null;
}

function stripQuotes(token) {
  const trimmed = token.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function matchesCriterion(cellVal, criterionRaw) {
  const crit = stripQuotes(criterionRaw);
  const opMatch = crit.match(/^(>=|<=|<>|!=|>|<|=)(.*)$/);

  if (opMatch) {
    const op = opMatch[1];
    const targetRaw = opMatch[2].trim();
    const cellNum = Number(cellVal);
    const targetNum = Number(targetRaw);
    const bothNumeric =
      cellVal !== null &&
      cellVal !== "" &&
      !Number.isNaN(cellNum) &&
      targetRaw !== "" &&
      !Number.isNaN(targetNum);

    if (op === ">") return bothNumeric && cellNum > targetNum;
    if (op === "<") return bothNumeric && cellNum < targetNum;
    if (op === ">=") return bothNumeric && cellNum >= targetNum;
    if (op === "<=") return bothNumeric && cellNum <= targetNum;
    if (op === "<>" || op === "!=") {
      return bothNumeric
        ? cellNum !== targetNum
        : String(cellVal ?? "").trim().toLowerCase() !== targetRaw.toLowerCase();
    }
    if (op === "=") {
      return bothNumeric
        ? cellNum === targetNum
        : String(cellVal ?? "").trim().toLowerCase() === targetRaw.toLowerCase();
    }
  }

  if (cellVal === null || cellVal === undefined) return crit === "";
  const cellNum = Number(cellVal);
  const critNum = Number(crit);
  if (!Number.isNaN(cellNum) && crit !== "" && !Number.isNaN(critNum)) {
    return cellNum === critNum;
  }
  return String(cellVal).trim().toLowerCase() === crit.toLowerCase();
}

export function isRowWiseFormula(formula) {
  if (!formula) return false;
  const trimmed = formula.trim();
  const expr = trimmed.startsWith("=") ? trimmed.slice(1).trim() : trimmed;
  // Range-based aggregations (SUM(E2:E26), SUMIFS(...), COUNTIFS(...)) are not row-wise
  if (/[A-Z]+\d*:[A-Z]+\d*/i.test(expr)) {
    return false;
  }
  return /\$?[A-Za-z]{1,3}\$?\d+/.test(expr) || /^(IF|ROUND|ABS|CONCAT|CONCATENATE|UPPER|LOWER|TRIM|LEN|AND|OR|NOT)\(/i.test(expr);
}

function tokenizeRowFormula(formula) {
  const expr = formula.trim().replace(/^=/, "").trim();
  const tokens = [];
  const regex = /\s*(?:("(?:[^"]|"")*")|(<=|>=|<>|!=|[+\-*/&<>=(),])|(\$?[A-Za-z]{1,3}\$?\d+)|(\d+(?:\.\d+)?|\.\d+)|([A-Za-z_][A-Za-z0-9_]*))/g;
  let pos = 0;
  while (pos < expr.length) {
    regex.lastIndex = pos;
    const m = regex.exec(expr);
    if (!m || m.index !== pos) return null;
    pos = regex.lastIndex;
    if (m[1] !== undefined) {
      tokens.push({ kind: "STRING", val: m[1].slice(1, -1).replace(/""/g, '"') });
    } else if (m[2] !== undefined) {
      tokens.push({ kind: "OP", val: m[2] });
    } else if (m[3] !== undefined) {
      tokens.push({ kind: "CELL", val: m[3] });
    } else if (m[4] !== undefined) {
      tokens.push({ kind: "NUMBER", val: Number(m[4]) });
    } else if (m[5] !== undefined) {
      const upper = m[5].toUpperCase();
      if (upper === "TRUE" || upper === "FALSE") {
        tokens.push({ kind: "BOOL", val: upper === "TRUE" });
      } else {
        tokens.push({ kind: "IDENT", val: upper });
      }
    }
  }
  return tokens;
}

function evalRowTokens(tokens, columns, row) {
  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const toNum = (v) => {
    if (v === null || v === undefined || v === "") return null;
    if (typeof v === "boolean") return v ? 1 : 0;
    const n = Number(v);
    return Number.isNaN(n) ? null : n;
  };
  const toBool = (v) => {
    if (v === null || v === undefined) return false;
    if (typeof v === "boolean") return v;
    const n = toNum(v);
    if (n !== null) return n !== 0;
    return ["true", "yes", "1"].includes(String(v).trim().toLowerCase());
  };

  function parseComparison() {
    let left = parseConcat();
    while (peek()?.kind === "OP" && ["=", "<>", "!=", "<", "<=", ">", ">="].includes(peek().val)) {
      const op = consume().val;
      const right = parseConcat();
      const ln = toNum(left);
      const rn = toNum(right);
      if (op === "=" || op === "<>" || op === "!=") {
        let eq = false;
        if (ln !== null && rn !== null) eq = ln === rn;
        else if (left == null && right == null) eq = true;
        else if (left == null || right == null) eq = (left == null && right === "") || (right == null && left === "");
        else eq = String(left).trim().toLowerCase() === String(right).trim().toLowerCase();
        left = op === "=" ? eq : !eq;
      } else if (ln === null || rn === null) {
        left = false;
      } else if (op === "<") left = ln < rn;
      else if (op === "<=") left = ln <= rn;
      else if (op === ">") left = ln > rn;
      else left = ln >= rn;
    }
    return left;
  }

  function parseConcat() {
    let left = parseAdd();
    while (peek()?.kind === "OP" && peek().val === "&") {
      consume();
      const right = parseAdd();
      left = `${left ?? ""}${right ?? ""}`;
    }
    return left;
  }

  function parseAdd() {
    let left = parseMul();
    while (peek()?.kind === "OP" && ["+", "-"].includes(peek().val)) {
      const op = consume().val;
      const right = parseMul();
      const ln = toNum(left);
      const rn = toNum(right);
      left = ln === null || rn === null ? null : op === "+" ? ln + rn : ln - rn;
    }
    return left;
  }

  function parseMul() {
    let left = parseUnary();
    while (peek()?.kind === "OP" && ["*", "/"].includes(peek().val)) {
      const op = consume().val;
      const right = parseUnary();
      const ln = toNum(left);
      const rn = toNum(right);
      if (ln === null || rn === null) left = null;
      else left = op === "*" ? ln * rn : rn === 0 ? null : ln / rn;
    }
    return left;
  }

  function parseUnary() {
    if (peek()?.kind === "OP" && ["+", "-"].includes(peek().val)) {
      const op = consume().val;
      const val = toNum(parseUnary());
      return val === null ? null : op === "-" ? -val : val;
    }
    return parsePrimary();
  }

  function parsePrimary() {
    const tok = consume();
    if (!tok) throw new Error("Unexpected end");
    if (tok.kind === "NUMBER" || tok.kind === "STRING" || tok.kind === "BOOL") return tok.val;
    if (tok.kind === "CELL") {
      const m = tok.val.match(/^\$?([A-Za-z]+)\$?\d+$/);
      const colIdx = columnLetterToIndex(m[1]);
      const colName = columns[colIdx];
      return colName !== undefined ? row?.[colName] : null;
    }
    if (tok.kind === "IDENT") {
      if (peek()?.kind === "OP" && peek().val === "(") {
        consume();
        const args = [];
        if (!(peek()?.kind === "OP" && peek().val === ")")) {
          while (true) {
            args.push(parseComparison());
            if (peek()?.kind === "OP" && peek().val === ",") consume();
            else break;
          }
        }
        consume(); // ')'
        const fn = tok.val;
        if (fn === "IF") return toBool(args[0]) ? args[1] : (args.length > 2 ? args[2] : false);
        if (fn === "AND") return args.every(toBool);
        if (fn === "OR") return args.some(toBool);
        if (fn === "NOT") return !toBool(args[0]);
        if (fn === "ISBLANK") return args[0] === null || args[0] === undefined || args[0] === "";
        if (fn === "ROUND") {
          const n = toNum(args[0]);
          const d = toNum(args[1]);
          return n === null || d === null ? null : Number(n.toFixed(d));
        }
        if (fn === "ABS") {
          const n = toNum(args[0]);
          return n === null ? null : Math.abs(n);
        }
        if (fn === "CONCAT" || fn === "CONCATENATE") return args.map((a) => a ?? "").join("");
        if (fn === "UPPER") return String(args[0] ?? "").toUpperCase();
        if (fn === "LOWER") return String(args[0] ?? "").toLowerCase();
        if (fn === "TRIM") return String(args[0] ?? "").trim();
        if (fn === "LEN") return String(args[0] ?? "").length;
        throw new Error(`Unsupported fn ${fn}`);
      }
      const matched = columns.find((c) => c.trim().toUpperCase() === tok.val);
      if (matched) return row?.[matched];
      throw new Error(`Unknown ident ${tok.val}`);
    }
    if (tok.kind === "OP" && tok.val === "(") {
      const inner = parseComparison();
      consume(); // ')'
      return inner;
    }
    throw new Error("Invalid syntax");
  }

  return parseComparison();
}

export function evaluateFormulaPreview(formula, columns, rows) {
  if (!formula || !columns?.length || !rows?.length) {
    return { supported: false, value: null, formatted: "—" };
  }

  if (isRowWiseFormula(formula)) {
    try {
      const tokens = tokenizeRowFormula(formula);
      if (tokens) {
        const val = evalRowTokens(tokens, columns, rows[0]);
        const display =
          val === null || val === undefined
            ? "NULL"
            : typeof val === "number"
            ? formatResult(val).formatted
            : String(val);
        return {
          supported: true,
          rowWise: true,
          value: val,
          formatted: `Row 2: ${display}`,
        };
      }
    } catch {
      // fall through to aggregate parser
    }
  }

  const trimmed = formula.trim();
  const expr = trimmed.startsWith("=") ? trimmed.slice(1).trim() : trimmed;
  const fnMatch = expr.match(/^([A-Z0-9_]+)\(([\s\S]*)\)$/i);
  if (!fnMatch) {
    return { supported: false, value: null, formatted: "Row-level / custom formula" };
  }

  const fnName = fnMatch[1].toUpperCase();
  const args = splitFormulaArgs(fnMatch[2]);

  const toNumeric = (arr) =>
    arr
      .map((v) => (v === null || v === undefined || v === "" ? NaN : Number(v)))
      .filter((n) => !Number.isNaN(n));

  try {
    if (["SUM", "AVERAGE", "MIN", "MAX", "COUNT"].includes(fnName)) {
      const vals = resolveRangeValues(args[0], columns, rows);
      if (!vals) return { supported: false, value: null, formatted: "Preview unavailable" };
      const nums = toNumeric(vals);
      if (fnName === "COUNT") return formatResult(nums.length);
      if (nums.length === 0) return formatResult(0);
      if (fnName === "SUM") return formatResult(nums.reduce((a, b) => a + b, 0));
      if (fnName === "AVERAGE") {
        return formatResult(nums.reduce((a, b) => a + b, 0) / nums.length);
      }
      if (fnName === "MIN") return formatResult(Math.min(...nums));
      if (fnName === "MAX") return formatResult(Math.max(...nums));
    }

    if (fnName === "COUNTA") {
      const vals = resolveRangeValues(args[0], columns, rows);
      if (!vals) return { supported: false, value: null, formatted: "Preview unavailable" };
      const nonEmpty = vals.filter((v) => v !== null && v !== undefined && String(v).trim() !== "");
      return formatResult(nonEmpty.length);
    }

    if (fnName === "COUNTIF" && args.length >= 2) {
      const critRange = resolveRangeValues(args[0], columns, rows);
      if (!critRange) return { supported: false, value: null, formatted: "Preview unavailable" };
      const count = critRange.filter((v) => matchesCriterion(v, args[1])).length;
      return formatResult(count);
    }

    if (fnName === "COUNTIFS" && args.length >= 2 && args.length % 2 === 0) {
      const pairs = [];
      for (let i = 0; i < args.length; i += 2) {
        const rng = resolveRangeValues(args[i], columns, rows);
        if (!rng) return { supported: false, value: null, formatted: "Preview unavailable" };
        pairs.push({ rng, crit: args[i + 1] });
      }
      const len = pairs[0].rng.length;
      let count = 0;
      for (let idx = 0; idx < len; idx += 1) {
        if (pairs.every((p) => matchesCriterion(p.rng[idx], p.crit))) {
          count += 1;
        }
      }
      return formatResult(count);
    }

    if ((fnName === "SUMIF" || fnName === "AVERAGEIF") && args.length >= 2) {
      const critRange = resolveRangeValues(args[0], columns, rows);
      const sumRange = args[2]
        ? resolveRangeValues(args[2], columns, rows)
        : critRange;
      if (!critRange || !sumRange) {
        return { supported: false, value: null, formatted: "Preview unavailable" };
      }
      const matched = [];
      for (let i = 0; i < critRange.length; i += 1) {
        if (matchesCriterion(critRange[i], args[1])) {
          const num = Number(sumRange[i]);
          if (sumRange[i] !== null && sumRange[i] !== "" && !Number.isNaN(num)) {
            matched.push(num);
          }
        }
      }
      if (fnName === "SUMIF") {
        return formatResult(matched.reduce((a, b) => a + b, 0));
      }
      return formatResult(
        matched.length ? matched.reduce((a, b) => a + b, 0) / matched.length : 0
      );
    }

    if (fnName === "SUMIFS" && args.length >= 3 && args.length % 2 === 1) {
      const sumRange = resolveRangeValues(args[0], columns, rows);
      if (!sumRange) return { supported: false, value: null, formatted: "Preview unavailable" };
      const pairs = [];
      for (let i = 1; i < args.length; i += 2) {
        const rng = resolveRangeValues(args[i], columns, rows);
        if (!rng) return { supported: false, value: null, formatted: "Preview unavailable" };
        pairs.push({ rng, crit: args[i + 1] });
      }
      let total = 0;
      for (let idx = 0; idx < sumRange.length; idx += 1) {
        if (pairs.every((p) => matchesCriterion(p.rng[idx], p.crit))) {
          const num = Number(sumRange[idx]);
          if (sumRange[idx] !== null && sumRange[idx] !== "" && !Number.isNaN(num)) {
            total += num;
          }
        }
      }
      return formatResult(total);
    }
  } catch {
    return { supported: false, value: null, formatted: "Preview unavailable" };
  }

  return { supported: false, value: null, formatted: "Copy formula into Excel to evaluate" };
}

function formatResult(num) {
  const rounded = Number.isInteger(num) ? num : Number(num.toFixed(2));
  return {
    supported: true,
    value: rounded,
    formatted: rounded.toLocaleString("en-US", { maximumFractionDigits: 2 }),
  };
}
