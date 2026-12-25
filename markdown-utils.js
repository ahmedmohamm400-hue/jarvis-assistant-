/** Linear-time, XSS-safe Markdown helpers. DOM output uses only safe node construction. */

const ALLOWED_LINK_PROTOCOLS = new Set(['https:', 'http:', 'mailto:']);
const MAX_LINK_LABEL = 180;
const MAX_LINK_URL = 2_000;
const MAX_LANGUAGE = 24;
export const COPY_FEEDBACK_MS = 1_400;

export function safeMarkdownUrl(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    const protocol = String(url.protocol || '').toLowerCase();
    if (!ALLOWED_LINK_PROTOCOLS.has(protocol)) return '';
    if (url.username || url.password) return '';
    return url.href;
  } catch {
    return '';
  }
}

function isSpace(char) {
  return char === ' ' || char === '\t';
}

function isDigit(char) {
  return char >= '0' && char <= '9';
}

function isLanguageChar(char) {
  const code = char.charCodeAt(0);
  return (code >= 48 && code <= 57)
    || (code >= 65 && code <= 90)
    || (code >= 97 && code <= 122)
    || char === '+'
    || char === '#'
    || char === '-'
    || char === '_'
    || char === '.';
}

function sanitizeLanguage(raw) {
  const text = String(raw ?? '').trim();
  let language = '';
  for (let i = 0; i < text.length && language.length < MAX_LANGUAGE; i += 1) {
    const char = text[i];
    if (!isLanguageChar(char)) break;
    language += char;
  }
  return language;
}

function headingLevel(line) {
  let level = 0;
  while (level < line.length && line[level] === '#' && level < 3) level += 1;
  if (level >= 1 && level <= 3 && line[level] === ' ') return level;
  return 0;
}

function fenceOpenLanguage(line) {
  if (!line.startsWith('```')) return null;
  return sanitizeLanguage(line.slice(3));
}

function isFenceClose(line) {
  if (!line.startsWith('```')) return false;
  for (let i = 3; i < line.length; i += 1) {
    if (!isSpace(line[i])) return false;
  }
  return true;
}

function bulletItemText(line) {
  if ((line.startsWith('- ') || line.startsWith('* ')) && line.length >= 2) return line.slice(2);
  return null;
}

function orderedItemText(line) {
  let i = 0;
  while (i < line.length && isDigit(line[i]) && i < 6) i += 1;
  if (i === 0) return null;
  if (line[i] === '.' && line[i + 1] === ' ') return line.slice(i + 2);
  return null;
}

function isBlockStart(line) {
  return Boolean(
    headingLevel(line)
    || fenceOpenLanguage(line) !== null
    || bulletItemText(line) !== null
    || orderedItemText(line) !== null
  );
}

function findClosing(text, start, marker) {
  const markerLength = marker.length;
  for (let i = start; i <= text.length - markerLength; i += 1) {
    if (text.startsWith(marker, i)) return i;
  }
  return -1;
}

function isMarkdownSpace(char) {
  return char === ' ' || char === '\t' || char === '\n' || char === '\r' || char === '\f';
}

function canOpenAsteriskEmphasis(text, index) {
  const next = text[index + 1];
  return Boolean(next) && next !== '*' && !isMarkdownSpace(next);
}

function canCloseAsteriskEmphasis(text, index) {
  const previous = text[index - 1];
  return Boolean(previous) && previous !== '*' && !isMarkdownSpace(previous);
}

function findAsteriskEmphasisClose(text, start) {
  for (let i = start; i < text.length; i += 1) {
    if (text[i] !== '*') continue;
    if (text[i + 1] === '*' || text[i - 1] === '*') continue;
    if (canCloseAsteriskEmphasis(text, i)) return i;
  }
  return -1;
}

function tryParseLink(text, start) {
  if (text[start] !== '[') return null;
  let i = start + 1;
  let label = '';
  while (i < text.length && text[i] !== ']') {
    if (text[i] === '\n') return null;
    label += text[i];
    i += 1;
    if (label.length > MAX_LINK_LABEL) return null;
  }
  if (i >= text.length || text[i] !== ']' || text[i + 1] !== '(') return null;
  i += 2;
  let url = '';
  while (i < text.length && text[i] !== ')') {
    if (isSpace(text[i]) || text[i] === '\n') return null;
    url += text[i];
    i += 1;
    if (url.length > MAX_LINK_URL) return null;
  }
  if (i >= text.length || text[i] !== ')' || !label || !url) return null;
  return { label, url, raw: text.slice(start, i + 1), end: i + 1 };
}

export function parseInline(text) {
  const source = String(text ?? '');
  const nodes = [];
  let i = 0;
  let plain = '';

  const flushPlain = () => {
    if (!plain) return;
    nodes.push({ type: 'text', value: plain });
    plain = '';
  };

  while (i < source.length) {
    const char = source[i];

    if (char === '`') {
      const close = findClosing(source, i + 1, '`');
      if (close !== -1) {
        flushPlain();
        nodes.push({ type: 'code', value: source.slice(i + 1, close) });
        i = close + 1;
        continue;
      }
    }

    if (source.startsWith('**', i)) {
      const close = findClosing(source, i + 2, '**');
      if (close !== -1 && close > i + 2) {
        flushPlain();
        nodes.push({ type: 'strong', children: parseInline(source.slice(i + 2, close)) });
        i = close + 2;
        continue;
      }
    }

    if (char === '*' && canOpenAsteriskEmphasis(source, i)) {
      const close = findAsteriskEmphasisClose(source, i + 1);
      if (close !== -1 && close > i + 1) {
        flushPlain();
        nodes.push({ type: 'em', children: parseInline(source.slice(i + 1, close)) });
        i = close + 1;
        continue;
      }
    }

    if (char === '[') {
      const link = tryParseLink(source, i);
      if (link) {
        flushPlain();
        const href = safeMarkdownUrl(link.url);
        if (href) nodes.push({ type: 'link', href, label: link.label });
        else nodes.push({ type: 'text', value: link.raw });
        i = link.end;
        continue;
      }
    }

    plain += char;
    i += 1;
  }

  flushPlain();
  return nodes;
}

export function parseMarkdown(source) {
  const text = String(source ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = text.split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i += 1;
      continue;
    }

    const language = fenceOpenLanguage(line);
    if (language !== null) {
      const body = [];
      i += 1;
      let closed = false;
      while (i < lines.length) {
        if (isFenceClose(lines[i])) {
          closed = true;
          i += 1;
          break;
        }
        body.push(lines[i]);
        i += 1;
      }
      blocks.push({ type: 'codeblock', language, text: body.join('\n'), closed });
      continue;
    }

    const level = headingLevel(line);
    if (level) {
      blocks.push({ type: 'heading', level, children: parseInline(line.slice(level + 1)) });
      i += 1;
      continue;
    }

    const bullet = bulletItemText(line);
    if (bullet !== null) {
      const items = [];
      while (i < lines.length) {
        const item = bulletItemText(lines[i]);
        if (item === null) break;
        items.push(parseInline(item));
        i += 1;
      }
      blocks.push({ type: 'list', ordered: false, items });
      continue;
    }

    const ordered = orderedItemText(line);
    if (ordered !== null) {
      const items = [];
      while (i < lines.length) {
        const item = orderedItemText(lines[i]);
        if (item === null) break;
        items.push(parseInline(item));
        i += 1;
      }
      blocks.push({ type: 'list', ordered: true, items });
      continue;
    }

    const paragraph = [line];
    i += 1;
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) {
      paragraph.push(lines[i]);
      i += 1;
    }
    blocks.push({ type: 'paragraph', children: parseInline(paragraph.join('\n')) });
  }

  return blocks;
}

function resolveDocument(doc) {
  if (doc) return doc;
  if (typeof document !== 'undefined') return document;
  return null;
}

function appendInline(parent, nodes, doc) {
  for (const node of nodes) {
    if (node.type === 'text') {
      parent.append(doc.createTextNode(node.value));
      continue;
    }
    if (node.type === 'code') {
      const code = doc.createElement('code');
      code.className = 'response-md-code';
      code.textContent = node.value;
      parent.append(code);
      continue;
    }
    if (node.type === 'strong') {
      const strong = doc.createElement('strong');
      appendInline(strong, node.children, doc);
      parent.append(strong);
      continue;
    }
    if (node.type === 'em') {
      const em = doc.createElement('em');
      appendInline(em, node.children, doc);
      parent.append(em);
      continue;
    }
    if (node.type === 'link') {
      const href = safeMarkdownUrl(node.href);
      if (!href) {
        parent.append(doc.createTextNode(node.label || ''));
        continue;
      }
      const link = doc.createElement('a');
      link.setAttribute('href', href);
      link.setAttribute('target', '_blank');
      link.setAttribute('rel', 'noopener noreferrer');
      link.textContent = node.label;
      parent.append(link);
    }
  }
}

async function writeClipboard(text, clipboard) {
  const writer = clipboard || (typeof navigator !== 'undefined' ? navigator.clipboard : null);
  if (!writer || typeof writer.writeText !== 'function') {
    throw new Error('Clipboard is unavailable.');
  }
  await writer.writeText(String(text ?? ''));
}

export async function copyHudCode(text, button, options = {}) {
  const label = button;
  try {
    await writeClipboard(text, options.clipboard);
    if (label) {
      label.textContent = 'Copied';
      const schedule = options.setTimeout || (typeof setTimeout === 'function' ? setTimeout : null);
      if (schedule) {
        schedule(() => {
          if (label.textContent === 'Copied') label.textContent = 'Copy';
        }, options.feedbackMs ?? COPY_FEEDBACK_MS);
      }
    }
    return true;
  } catch {
    if (label) {
      label.textContent = 'Copy failed';
      const schedule = options.setTimeout || (typeof setTimeout === 'function' ? setTimeout : null);
      if (schedule) {
        schedule(() => {
          if (label.textContent === 'Copy failed') label.textContent = 'Copy';
        }, options.feedbackMs ?? COPY_FEEDBACK_MS);
      }
    }
    return false;
  }
}

function renderCodeCard(block, doc, options) {
  const card = doc.createElement('div');
  card.className = 'response-code-card';
  if (!block.closed) card.setAttribute('data-open-fence', 'true');

  const head = doc.createElement('div');
  head.className = 'response-code-head';

  const lang = doc.createElement('span');
  lang.className = 'response-code-lang';
  lang.textContent = block.language || 'code';
  head.append(lang);

  const copy = doc.createElement('button');
  copy.className = 'response-code-copy';
  copy.setAttribute('type', 'button');
  copy.setAttribute('aria-label', 'Copy code');
  copy.textContent = 'Copy';
  copy.addEventListener('click', () => {
    void copyHudCode(block.text, copy, options);
  });
  head.append(copy);
  card.append(head);

  const pre = doc.createElement('pre');
  pre.className = 'response-code-pre';
  const code = doc.createElement('code');
  code.textContent = block.text;
  pre.append(code);
  card.append(pre);
  return card;
}

export function renderMarkdown(container, source, options = {}) {
  const doc = resolveDocument(options.document);
  if (!container || !doc) return [];
  const blocks = parseMarkdown(source);
  container.replaceChildren();

  if (!blocks.length) {
    const text = String(source ?? '');
    if (text) container.append(doc.createTextNode(text));
    return blocks;
  }

  for (const block of blocks) {
    if (block.type === 'heading') {
      const heading = doc.createElement(`h${block.level}`);
      heading.className = `response-md-h response-md-h${block.level}`;
      appendInline(heading, block.children, doc);
      container.append(heading);
      continue;
    }
    if (block.type === 'paragraph') {
      const paragraph = doc.createElement('p');
      paragraph.className = 'response-md-p';
      appendInline(paragraph, block.children, doc);
      container.append(paragraph);
      continue;
    }
    if (block.type === 'list') {
      const list = doc.createElement(block.ordered ? 'ol' : 'ul');
      list.className = block.ordered ? 'response-md-ol' : 'response-md-ul';
      for (const item of block.items) {
        const li = doc.createElement('li');
        appendInline(li, item, doc);
        list.append(li);
      }
      container.append(list);
      continue;
    }
    if (block.type === 'codeblock') {
      container.append(renderCodeCard(block, doc, options));
    }
  }

  return blocks;
}
