import { createHash, randomUUID } from 'node:crypto';
import { readFile, rename, unlink, writeFile } from 'node:fs/promises';

const letters = 'ABCDE';
const dataRoot = new URL('./data/', import.meta.url);
const idPattern = /^[a-z][a-z0-9-]*$/;
const editsName = 'question-edits.json';
const editsFile = new URL(editsName, dataRoot);
const catalogName = 'catalog.json';
let writeQueue = Promise.resolve();

async function readJson(name) {
  try {
    return JSON.parse(await readFile(new URL(name, dataRoot), 'utf8'));
  } catch (error) {
    throw new Error('data/' + name + ' — ' + error.message, { cause: error });
  }
}

export async function readQuestionEdits() {
  try {
    return JSON.parse(await readFile(editsFile, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return { questions: [], caseContexts: {} };
    throw new Error('data/' + editsName + ' — ' + error.message);
  }
}

async function writeJson(name, value) {
  const temporary = new URL('.' + name + '-' + randomUUID() + '.tmp', dataRoot);
  try {
    await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
    await rename(temporary, new URL(name, dataRoot));
  } finally {
    await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

export function writeQuestionEdits(edits) {
  return writeJson(editsName, edits);
}

export function readCatalog() {
  return readJson(catalogName);
}

export function writeCatalog(catalog) {
  return writeJson(catalogName, catalog);
}

export function chapterVersion(chapters) {
  return createHash('sha256').update(JSON.stringify(chapters)).digest('base64url');
}

export function queueBankWrite(change) {
  const operation = writeQueue.then(change);
  writeQueue = operation.catch(() => {});
  return operation;
}

function requireValue(condition, message) {
  if (!condition) throw new Error(message);
}

function text(value) {
  return typeof value === 'string' && Boolean(value.trim());
}

function object(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}

function mixBlocks(questions, cases) {
  const blocks = new Map();
  for (const question of questions) {
    const key = Object.hasOwn(cases, question.type) ? 'case:' + question.type : 'question:' + question.id;
    if (!blocks.has(key)) blocks.set(key, []);
    blocks.get(key).push(question.id);
  }

  const order = Array.from(blocks.values());
  let seed = 59167;
  for (let index = order.length - 1; index > 0; index -= 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const target = Math.floor(seed / 4294967296 * (index + 1));
    [order[index], order[target]] = [order[target], order[index]];
  }
  return order.flat();
}

function readQuestion(record, topic, tag, cases, sources) {
  requireValue(object(record), tag + ' must be an object.');
  const { id, type, context, prompt, options, answer, why, zh, ref, subject, answerRevision } = record;
  requireValue(text(id) && idPattern.test(id), tag + ' has an invalid ID.');
  requireValue(type === 'm' || type === 'c' || type === 's' || Object.hasOwn(cases, type), tag + ' has an unknown question type or case ID.');
  requireValue(text(prompt) && text(why), tag + ' needs a prompt and explanation.');
  requireValue(zh === undefined || typeof zh === 'string', tag + ' has an invalid Chinese takeaway.');
  requireValue(typeof context === 'string', tag + ' needs a context string, which may be empty.');
  requireValue(object(options) && Object.keys(options).length === letters.length, tag + ' needs options A through E.');
  const choices = Array.from(letters, letter => options[letter]);
  requireValue(choices.every(text) && new Set(choices.map(value => value.trim().toLowerCase())).size === letters.length,
    tag + ' needs five distinct choices.');
  requireValue(typeof answer === 'string' && answer.length === 1 && letters.includes(answer), tag + ' needs answer A through E.');
  requireValue(!ref || Object.hasOwn(sources, ref), tag + ' has an unknown source key.');
  requireValue(subject === undefined || subject === 'pharmacology' || subject === 'pathophysiology',
    tag + ' needs pharmacology or pathophysiology when a subject is set.');
  requireValue(answerRevision === undefined || (text(answerRevision) && /^[0-9a-f-]{36}$/.test(answerRevision)),
    tag + ' has an invalid answer revision.');
  return { id, topic, type, context, prompt, choices, answer: letters.indexOf(answer), why, zh: zh ?? '', ref, subject, answerRevision };
}

export async function loadBank(edits, catalogOverride) {
  const userEdits = edits === undefined ? await readQuestionEdits() : edits;
  const [catalog, cases, curatedIds] = await Promise.all([
    catalogOverride ?? readCatalog(),
    readJson('cases.json'),
    readJson('mixed-practice.json'),
  ]);
  const { chapters, sources, guides } = catalog;
  requireValue(Array.isArray(chapters) && chapters.length, 'catalog.json needs a nonempty chapters array.');
  requireValue(sources && guides, 'catalog.json needs sources and guides.');
  requireValue(object(cases), 'cases.json needs an object keyed by case ID.');
  requireValue(object(userEdits) && Array.isArray(userEdits.questions) && object(userEdits.caseContexts),
    editsName + ' needs questions and caseContexts.');

  for (const [id, item] of Object.entries(cases)) {
    requireValue(text(id) && idPattern.test(id) && id !== 'm' && id !== 'c', 'Invalid case ID ' + id);
    requireValue(item && text(item.title) && text(item.context), id + ' needs a case title and context.');
    requireValue(item.extended === undefined || typeof item.extended === 'boolean', id + ' extended must be true or false.');
  }
  for (const [id, context] of Object.entries(userEdits.caseContexts)) {
    requireValue(Object.hasOwn(cases, id) && text(context), editsName + ' has an invalid case context for ' + id + '.');
    cases[id].context = context;
  }

  const chapterQuestions = new Map();
  for (const { id, label, group, guide, number, page, custom } of chapters) {
    requireValue(text(id) && idPattern.test(id) && !chapterQuestions.has(id) && id !== 'all' && id !== 'mixed-practice',
      'Invalid or repeated chapter ID ' + id);
    requireValue(text(label) && text(group), id + ' needs a label and group.');
    requireValue(custom === undefined || typeof custom === 'boolean', id + ' custom must be true or false.');
    const withoutGuide = custom && guide === undefined && number === undefined && page === undefined;
    requireValue(withoutGuide || (Object.hasOwn(guides, guide) && Number.isInteger(number) && number > 0
      && Number.isInteger(page) && page > 0), id + ' needs a valid guide, chapter number and page.');
    chapterQuestions.set(id, []);
  }

  const overrides = new Map();
  for (const record of userEdits.questions) {
    requireValue(object(record) && chapterQuestions.has(record.topic) && !overrides.has(record.id),
      editsName + ' has an unknown chapter or duplicate question ID.');
    const tag = editsName + ' item ' + record.id;
    overrides.set(record.id, readQuestion(record, record.topic, tag, cases, sources));
  }

  const baseIds = new Set();
  const questionsByChapter = await Promise.all(chapters.map(async chapter => {
    try {
      return await readJson('questions/' + chapter.id + '.json');
    } catch (error) {
      if (chapter.custom && error.cause?.code === 'ENOENT') return [];
      throw error;
    }
  }));
  for (const [index, records] of questionsByChapter.entries()) {
    const topic = chapters[index].id;
    const file = 'questions/' + topic + '.json';
    requireValue(Array.isArray(records) && (records.length || chapters[index].custom),
      file + ' needs an array of questions. Course chapters need at least one question.');
    for (const record of records) {
      const question = readQuestion(record, topic, file + ' item ' + record?.id, cases, sources);
      requireValue(!baseIds.has(question.id), 'Duplicate question ID ' + question.id + '.');
      baseIds.add(question.id);
      const updated = overrides.get(question.id);
      if (updated) {
        if (Object.hasOwn(cases, question.type)) {
          requireValue(updated.type === question.type && updated.topic === topic,
            'Shared-case question ' + question.id + ' must stay with its case.');
        }
        chapterQuestions.get(updated.topic).push(updated);
        overrides.delete(question.id);
      } else {
        chapterQuestions.get(topic).push(question);
      }
    }
  }
  for (const question of overrides.values()) chapterQuestions.get(question.topic).push(question);

  const questions = Array.from(chapterQuestions.values()).flat();
  const questionIds = new Set(questions.map(question => question.id));
  requireValue(Array.isArray(curatedIds) && new Set(curatedIds).size === curatedIds.length
    && curatedIds.every(id => questionIds.has(id)), 'mixed-practice.json needs a list of distinct, existing question IDs.');
  const curatedSet = new Set(curatedIds);
  const practiceIds = [...curatedIds, ...userEdits.questions.map(item => item.id).filter(id => !curatedSet.has(id))];

  const byCase = new Map();
  for (const question of questions) {
    if (Object.hasOwn(cases, question.type)) {
      if (!byCase.has(question.type)) byCase.set(question.type, []);
      byCase.get(question.type).push(question);
    }
    const editData = JSON.stringify([question, cases[question.type]?.context]);
    question.editVersion = createHash('sha256').update(editData).digest('base64url');
  }
  for (const [caseId, items] of byCase) {
    for (const [index, question] of items.entries()) {
      question.casePart = index + 1;
      question.caseSize = items.length;
      question.extended = Boolean(cases[caseId].extended);
    }
  }

  const chapterCounts = chapters.map(chapter => {
    const items = chapterQuestions.get(chapter.id);
    return { ...chapter, count: items.length, extendedCount: items.filter(question => question.extended).length };
  });
  return {
    chapters: chapterCounts, chapterVersion: chapterVersion(chapters), cases, sources, guides, questions,
    mixedIds: mixBlocks(questions, cases), practiceIds,
  };
}
