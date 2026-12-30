/**
 * Lightweight, zero-dependency YAML parser tailored for DevOps & API specs
 * (Docker Compose, Kubernetes multi-doc YAML, OpenAPI, AsyncAPI).
 *
 * Supports:
 * - Multi-document streams separated by `---` / `...`
 * - Nested block mappings & sequences (including `- key: value` sequence-of-mappings)
 * - Flow sequences `[a, b]` and flow mappings `{ a: 1, b: 2 }`
 * - Single- and double-quoted strings with escapes
 * - Block scalars (`|`, `|-`, `|+`, `>`, `>-`, `>+`)
 * - Comments (`# ...` outside quotes)
 * - Booleans, integers, floats, null / `~`, and unquoted strings (including `${VAR:-default}`)
 */

interface LineInfo {
  indent: number;
  text: string;
  raw: string;
  lineNo: number;
}

function stripComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      if (i === 0 || line[i - 1] !== '\\') {
        inDouble = !inDouble;
      }
    } else if (ch === '#' && !inSingle && !inDouble) {
      if (i === 0 || line[i - 1] === ' ' || line[i - 1] === '\t') {
        return line.slice(0, i).trimEnd();
      }
    }
  }
  return line.trimEnd();
}

function splitTopLevel(str: string, sep: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let depthSquare = 0;
  let depthCurly = 0;
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      cur += ch;
    } else if (ch === '"' && !inSingle) {
      if (i === 0 || str[i - 1] !== '\\') inDouble = !inDouble;
      cur += ch;
    } else if (!inSingle && !inDouble) {
      if (ch === '[') depthSquare++;
      else if (ch === ']') depthSquare--;
      else if (ch === '{') depthCurly++;
      else if (ch === '}') depthCurly--;
      else if (ch === sep && depthSquare === 0 && depthCurly === 0) {
        parts.push(cur);
        cur = '';
        continue;
      }
      cur += ch;
    } else {
      cur += ch;
    }
  }
  if (cur.trim().length > 0) parts.push(cur);
  return parts;
}

function findMappingColon(text: string): number {
  let inSingle = false;
  let inDouble = false;
  let depthSquare = 0;
  let depthCurly = 0;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      if (i === 0 || text[i - 1] !== '\\') inDouble = !inDouble;
    } else if (!inSingle && !inDouble) {
      if (ch === '[') depthSquare++;
      else if (ch === ']') depthSquare--;
      else if (ch === '{') depthCurly++;
      else if (ch === '}') depthCurly--;
      else if (ch === ':' && depthSquare === 0 && depthCurly === 0) {
        const next = text[i + 1];
        if (next === undefined || next === ' ' || next === '\t') {
          return i;
        }
      }
    }
  }
  return -1;
}

export function parseScalar(raw: string): unknown {
  const s = raw.trim();
  if (s === '' || s === 'null' || s === '~' || s === 'Null' || s === 'NULL') return null;
  if (s === 'true' || s === 'True' || s === 'TRUE') return true;
  if (s === 'false' || s === 'False' || s === 'FALSE') return false;

  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    const inner = s.slice(1, -1);
    if (s.startsWith('"')) {
      return inner
        .replace(/\\n/g, '\n')
        .replace(/\\r/g, '\r')
        .replace(/\\t/g, '\t')
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, '\\');
    }
    return inner.replace(/''/g, "'");
  }

  if (s.startsWith('[') && s.endsWith(']')) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    return splitTopLevel(inner, ',').map((item) => parseScalar(item));
  }

  if (s.startsWith('{') && s.endsWith('}')) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return {};
    const obj: Record<string, unknown> = {};
    for (const part of splitTopLevel(inner, ',')) {
      const colonIdx = findMappingColon(part);
      if (colonIdx >= 0) {
        const k = String(parseScalar(part.slice(0, colonIdx)) ?? '').trim();
        const v = parseScalar(part.slice(colonIdx + 1));
        if (k) obj[k] = v;
      }
    }
    return obj;
  }

  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(s)) {
    const num = Number(s);
    if (!Number.isNaN(num)) return num;
  }

  return s;
}

function unquoteKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseBlockScalar(lines: LineInfo[], startIdx: number, parentIndent: number, indicator: string): { value: string; nextIdx: number } {
  const folded = indicator.startsWith('>');
  const chompStrip = indicator.includes('-');
  const collected: string[] = [];
  let blockIndent = -1;
  let i = startIdx;

  while (i < lines.length) {
    const line = lines[i];
    if (line.raw.trim() === '') {
      collected.push('');
      i++;
      continue;
    }
    if (line.indent <= parentIndent) {
      break;
    }
    if (blockIndent < 0) blockIndent = line.indent;
    collected.push(line.raw.slice(Math.min(blockIndent, line.raw.length)));
    i++;
  }

  let result = folded ? collected.join(' ').replace(/\s+/g, ' ') : collected.join('\n');
  if (chompStrip) result = result.replace(/\n+$/, '');
  return { value: result, nextIdx: i };
}

function parseNode(lines: LineInfo[], startIdx: number, minIndent: number): { value: unknown; nextIdx: number } {
  let i = startIdx;
  while (i < lines.length && lines[i].text === '') i++;
  if (i >= lines.length || lines[i].indent < minIndent) {
    return { value: null, nextIdx: i };
  }

  const baseIndent = lines[i].indent;
  const firstText = lines[i].text;

  // Sequence
  if (firstText === '-' || firstText.startsWith('- ')) {
    const arr: unknown[] = [];
    while (i < lines.length) {
      if (lines[i].text === '') {
        i++;
        continue;
      }
      if (lines[i].indent < baseIndent) break;
      if (lines[i].indent > baseIndent) {
        // Unexpected over-indentation; skip safely
        i++;
        continue;
      }
      const t = lines[i].text;
      if (!(t === '-' || t.startsWith('- '))) break;

      const afterDash = t.length > 2 ? t.slice(2).trimStart() : '';
      if (!afterDash) {
        const child = parseNode(lines, i + 1, baseIndent + 1);
        arr.push(child.value);
        i = child.nextIdx;
      } else {
        const colonIdx = findMappingColon(afterDash);
        if (colonIdx >= 0 && !afterDash.startsWith('{') && !afterDash.startsWith('[')) {
          // Inline mapping inside sequence item: `- name: foo`
          const itemIndent = baseIndent + 2;
          const virtualLine: LineInfo = {
            indent: itemIndent,
            text: afterDash,
            raw: ' '.repeat(itemIndent) + afterDash,
            lineNo: lines[i].lineNo,
          };
          const subLines: LineInfo[] = [virtualLine];
          let j = i + 1;
          while (j < lines.length) {
            if (lines[j].text === '') {
              subLines.push(lines[j]);
              j++;
              continue;
            }
            if (lines[j].indent <= baseIndent) break;
            subLines.push(lines[j]);
            j++;
          }
          const parsedItem = parseMapping(subLines, 0, itemIndent);
          arr.push(parsedItem.value);
          i = j;
        } else {
          arr.push(parseScalar(afterDash));
          i++;
        }
      }
    }
    return { value: arr, nextIdx: i };
  }

  // Mapping
  if (findMappingColon(firstText) >= 0) {
    return parseMapping(lines, i, baseIndent);
  }

  // Scalar
  return { value: parseScalar(firstText), nextIdx: i + 1 };
}

function parseMapping(lines: LineInfo[], startIdx: number, baseIndent: number): { value: Record<string, unknown>; nextIdx: number } {
  const obj: Record<string, unknown> = {};
  let i = startIdx;

  while (i < lines.length) {
    if (lines[i].text === '') {
      i++;
      continue;
    }
    if (lines[i].indent < baseIndent) break;
    if (lines[i].indent > baseIndent) {
      i++;
      continue;
    }

    const t = lines[i].text;
    if (t === '-' || t.startsWith('- ')) break;

    const colonIdx = findMappingColon(t);
    if (colonIdx < 0) {
      i++;
      continue;
    }

    const key = unquoteKey(t.slice(0, colonIdx));
    const rest = t.slice(colonIdx + 1).trim();

    if (rest === '|' || rest === '|-' || rest === '|+' || rest === '>' || rest === '>-' || rest === '>+') {
      const blk = parseBlockScalar(lines, i + 1, baseIndent, rest);
      obj[key] = blk.value;
      i = blk.nextIdx;
    } else if (rest === '') {
      // Check next non-empty line
      let next = i + 1;
      while (next < lines.length && lines[next].text === '') next++;
      if (next < lines.length && lines[next].indent > baseIndent) {
        const child = parseNode(lines, next, lines[next].indent);
        obj[key] = child.value;
        i = child.nextIdx;
      } else if (
        next < lines.length &&
        lines[next].indent === baseIndent &&
        (lines[next].text === '-' || lines[next].text.startsWith('- '))
      ) {
        // YAML allows sequence items at the same indent as their parent mapping key
        const child = parseNode(lines, next, baseIndent);
        obj[key] = child.value;
        i = child.nextIdx;
      } else {
        obj[key] = null;
        i = next;
      }
    } else {
      obj[key] = parseScalar(rest);
      i++;
    }
  }

  return { value: obj, nextIdx: i };
}

function parseSingleYamlDoc(rawDoc: string): unknown {
  const rawLines = rawDoc.replace(/\r\n/g, '\n').split('\n');
  const lines: LineInfo[] = [];

  for (let idx = 0; idx < rawLines.length; idx++) {
    const raw = rawLines[idx];
    const stripped = stripComment(raw);
    const trimmed = stripped.trimStart();
    const indent = stripped.length - trimmed.length;
    lines.push({
      indent,
      text: trimmed,
      raw,
      lineNo: idx + 1,
    });
  }

  const parsed = parseNode(lines, 0, 0);
  return parsed.value;
}

/**
 * Parses a single-document YAML string.
 */
export function parseYaml(content: string): unknown {
  const docs = parseYamlDocuments(content);
  return docs.length > 0 ? docs[0] : null;
}

/**
 * Parses a multi-document YAML stream (separated by `---` / `...`) and returns
 * all non-null parsed documents.
 */
export function parseYamlDocuments(content: string): unknown[] {
  const rawLines = content.replace(/\r\n/g, '\n').split('\n');
  const chunks: string[][] = [];
  let current: string[] = [];

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (trimmed === '---' || trimmed.startsWith('--- ')) {
      if (current.some((l) => stripComment(l).trim() !== '')) {
        chunks.push(current);
      }
      current = [];
    } else if (trimmed === '...') {
      if (current.some((l) => stripComment(l).trim() !== '')) {
        chunks.push(current);
      }
      current = [];
    } else {
      current.push(line);
    }
  }
  if (current.some((l) => stripComment(l).trim() !== '')) {
    chunks.push(current);
  }

  const docs: unknown[] = [];
  for (const chunk of chunks) {
    const parsed = parseSingleYamlDoc(chunk.join('\n'));
    if (parsed !== null && parsed !== undefined) {
      docs.push(parsed);
    }
  }
  return docs;
}
