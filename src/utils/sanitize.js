const ESCAPE_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
};

const DISALLOWED_CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

function escapeHtml(value) {
  return value.replace(/[&<>"]/g, (character) => ESCAPE_MAP[character]);
}

function normalizeText(value, { allowNewlines = false } = {}) {
  if (typeof value !== 'string') return '';

  let clean = value.normalize('NFC').replace(DISALLOWED_CONTROL_RE, '');

  if (allowNewlines) {
    return clean
      .replace(/\r\n?/g, '\n')
      .replace(/[\u2028\u2029]/g, '\n')
      .replace(/[ \t]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  return clean.replace(/\s+/g, ' ').trim();
}

function sanitizeText(value, options) {
  return escapeHtml(normalizeText(value, options));
}

function charLength(value) {
  return Array.from(value).length;
}

module.exports = {
  charLength,
  escapeHtml,
  normalizeText,
  sanitizeText,
};
