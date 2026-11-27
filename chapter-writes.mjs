import { chapterVersion, loadBank, queueBankWrite, readCatalog, writeCatalog } from './bank.mjs';
import { QuestionRequestError } from './question-writes.mjs';

const codeFormat = /^[a-z][a-z0-9-]{0,63}$/;
const reservedCodes = new Set(['all', 'mixed-practice']);

function requireInput(condition, message, status = 400) {
  if (!condition) throw new QuestionRequestError(status, message);
}

function name(value, label) {
  requireInput(typeof value === 'string' && value.trim(), label + ' is required.');
  const cleaned = value.trim();
  requireInput(cleaned.length <= 110, label + ' must be at most 110 characters.');
  return cleaned;
}

export function organizeChapters(input) {
  requireInput(input && Array.isArray(input.chapters) && input.chapters.length, 'Supply the chapter list in its new order.');
  return queueBankWrite(async () => {
    const catalog = await readCatalog();
    requireInput(input.version === chapterVersion(catalog.chapters),
      'The chapter arrangement changed in another view. Refresh the app before organizing it again.', 409);

    const existing = new Map(catalog.chapters.map(chapter => [chapter.id, chapter]));
    const codes = new Set();
    const groups = new Map();
    for (const [index, row] of input.chapters.entries()) {
      const tag = 'Chapter ' + (index + 1);
      requireInput(row && typeof row.id === 'string' && codeFormat.test(row.id) && !reservedCodes.has(row.id),
        tag + ' needs a chapter code that starts with a lowercase letter and uses lowercase letters, digits or hyphens.');
      requireInput(!codes.has(row.id), 'Chapter code "' + row.id + '" is already in use.');
      codes.add(row.id);
      const label = name(row.label, tag + ' name');
      const group = name(row.group, tag + ' group');
      const groupKey = group.toLowerCase();
      if (!groups.has(groupKey)) groups.set(groupKey, { name: group, chapters: [] });
      const target = groups.get(groupKey);
      const previous = existing.get(row.id);
      target.chapters.push({ ...(previous ?? { id: row.id, custom: true }), label, group: target.name });
    }
    requireInput(Array.from(existing.keys()).every(id => codes.has(id)),
      'Keep each existing chapter and its code when saving the arrangement.');

    const chapters = Array.from(groups.values()).flatMap(group => group.chapters);
    const nextCatalog = { ...catalog, chapters };
    const bank = await loadBank(undefined, nextCatalog);
    await writeCatalog(nextCatalog);
    return { bank };
  });
}
