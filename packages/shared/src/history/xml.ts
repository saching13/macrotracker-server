/*
 * A small XML reader, for the parts of a spreadsheet: elements, attributes,
 * entities, CDATA and comments. Names lose their namespace prefix. It refuses
 * a DOCTYPE, so a file can't define entities of its own. It goes through the
 * text once, without recursion, so a large or deeply nested file is fine.
 */

export class XmlError extends Error {
  override name = 'XmlError';
}

export interface XmlElement {
  name: string;
  attributes: ReadonlyMap<string, string>;
  children: XmlElement[];
  /** Its own text, not that of the elements in it. */
  text: string;
}

const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** The character `&…;` stands for; null for one that isn't known. */
function entity(name: string): string | null {
  const code = /^#(?:x([0-9a-f]+)|([0-9]+))$/i.exec(name);
  if (!code) return Object.hasOwn(ENTITIES, name) ? ENTITIES[name]! : null;
  const point = code[1] !== undefined ? parseInt(code[1], 16) : Number(code[2]);
  return point <= 0x10ffff ? String.fromCodePoint(point) : null;
}

const LONGEST_ENTITY = 12;

/** `raw` with its entities replaced; unknown ones stay as they're written. */
function decode(raw: string): string {
  let out = '';
  let from = 0;
  for (let amp = raw.indexOf('&'); amp !== -1; amp = raw.indexOf('&', amp + 1)) {
    const end = raw.slice(amp, amp + LONGEST_ENTITY).indexOf(';');
    const char = end === -1 ? null : entity(raw.slice(amp + 1, amp + end));
    if (char === null) continue;
    out += raw.slice(from, amp) + char;
    from = amp + end + 1;
  }
  return out + raw.slice(from);
}

const localName = (name: string) => name.slice(name.indexOf(':') + 1);
const isSpace = (c: string | undefined) => c === ' ' || c === '\n' || c === '\r' || c === '\t';

export function parseXml(text: string): XmlElement {
  let at = text.startsWith('\uFEFF') ? 1 : 0;
  let root: XmlElement | null = null;
  const open: { element: XmlElement; tag: string }[] = [];

  /** Moves past the next `end` and returns what was before it. */
  const until = (end: string): string => {
    const i = text.indexOf(end, at);
    if (i === -1) throw new XmlError(`"${end}" is missing`);
    const part = text.slice(at, i);
    at = i + end.length;
    return part;
  };
  const skipSpace = () => {
    while (isSpace(text[at])) at++;
  };
  const readName = (): string => {
    const start = at;
    while (at < text.length && !isSpace(text[at]) && !'/>=<"\''.includes(text[at]!)) at++;
    if (at === start) throw new XmlError('a name is missing');
    return text.slice(start, at);
  };
  const addText = (part: string) => {
    const parent = open.at(-1);
    if (parent) parent.element.text += part;
    else if (part.trim() !== '') throw new XmlError('text outside the document');
  };

  /** After `<`. */
  const startTag = () => {
    const tag = readName();
    const attributes = new Map<string, string>();
    for (;;) {
      skipSpace();
      if (text[at] === '>' || text.startsWith('/>', at)) break;
      const name = readName();
      skipSpace();
      if (text[at++] !== '=') throw new XmlError('an attribute has no value');
      skipSpace();
      const quote = text[at++];
      if (quote !== '"' && quote !== "'") throw new XmlError('an attribute has no quotes');
      const value = decode(until(quote));
      if (name !== 'xmlns' && !name.startsWith('xmlns:')) attributes.set(localName(name), value);
    }
    const element: XmlElement = { name: localName(tag), attributes, children: [], text: '' };
    const parent = open.at(-1);
    if (parent) parent.element.children.push(element);
    else if (root) throw new XmlError('more than one document');
    else root = element;
    if (text[at] === '>') {
      at++;
      open.push({ element, tag });
    } else at += 2;
  };

  while (at < text.length) {
    if (text[at] !== '<') {
      const next = text.indexOf('<', at);
      const end = next === -1 ? text.length : next;
      addText(decode(text.slice(at, end)));
      at = end;
    } else if (text.startsWith('<!--', at)) {
      at += 4;
      until('-->');
    } else if (text.startsWith('<![CDATA[', at)) {
      at += 9;
      addText(until(']]>'));
    } else if (text.startsWith('<?', at)) {
      until('?>');
    } else if (text.startsWith('<!', at)) {
      throw new XmlError('a DOCTYPE isn’t allowed');
    } else if (text.startsWith('</', at)) {
      at += 2;
      if (until('>').trimEnd() !== open.pop()?.tag) throw new XmlError('an element isn’t closed');
    } else {
      at++;
      startTag();
    }
  }
  if (!root || open.length > 0) throw new XmlError('the document is cut short');
  return root;
}

/** Every element named `name` inside `element`, in order. */
export function* elementsIn(element: XmlElement, name: string): Generator<XmlElement> {
  const left = [...element.children].reverse();
  for (let next = left.pop(); next; next = left.pop()) {
    if (next.name === name) yield next;
    for (let i = next.children.length - 1; i >= 0; i--) left.push(next.children[i]!);
  }
}
