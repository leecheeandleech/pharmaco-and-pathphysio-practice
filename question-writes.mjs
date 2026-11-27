import { randomUUID } from 'node:crypto';
import { loadBank, queueBankWrite, readQuestionEdits, writeQuestionEdits } from './bank.mjs';

const letters = 'ABCDE';
const subjects = new Set(['pharmacology', 'pathophysiology']);
const fields = new Set(['topic', 'prompt', 'choices', 'answer', 'why', 'context', 'zh', 'subject', 'id', 'ref']);

export class QuestionRequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function validate(condition, message, status = 400) {
  if (!condition) throw new QuestionRequestError(status, message);
}

function isObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}

function readText(value, label, maxLength, required = false) {
  validate(typeof value === 'string' || (!required && value === undefined), label + ' must be text.');
  const result = (value ?? '').trim();
  validate(!required || result, label + ' is required.');
  validate(result.length <= maxLength, label + ' exceeds ' + maxLength + ' characters.');
  return result;
}

function toRecord(input, bank, label, previous) {
  validate(isObject(input), label + ' must be an object.');
  const unknown = Object.keys(input).find(key => !fields.has(key));
  validate(!unknown, label + ' has an unknown field "' + unknown + '".');
  const topic = readText(input.topic, label + ' chapter (topic)', 80, true).toLowerCase();
  validate(bank.chapters.some(chapter => chapter.id === topic), label + ' has an unknown chapter code "' + topic + '".');
  const caseQuestion = previous && Object.hasOwn(bank.cases, previous.type);
  validate(!caseQuestion || topic === previous.topic, label + ' must stay in the chapter of its shared case.');

  const id = readText(input.id, label + ' ID', 80);
  validate(!id || /^[a-z][a-z0-9-]*$/.test(id),
    label + ' ID must start with a lowercase letter and use lowercase letters, digits or hyphens.');
  validate(!previous || !id || id === previous.id, label + ' ID cannot be changed.');
  const context = readText(input.context, label + ' clinical context', 18000);
  const prompt = readText(input.prompt, label + ' prompt', 6000, true);
  validate(Array.isArray(input.choices) && input.choices.length === letters.length,
    label + ' needs five choices in A–E order.');
  const choices = input.choices.map((choice, index) => readText(choice, label + ' choice ' + letters[index], 3000, true));
  validate(new Set(choices.map(choice => choice.toLowerCase())).size === letters.length, label + ' choices must be distinct.');
  const answer = readText(input.answer, label + ' answer', 1, true).toUpperCase();
  validate(letters.includes(answer), label + ' answer must be a letter from A to E.');

  const why = readText(input.why, label + ' explanation (why)', 12000, true);
  const zh = readText(input.zh, label + ' Chinese takeaway', 12000);
  const subject = readText(input.subject, label + ' subject', 80);
  const ref = readText(input.ref, label + ' reference', 80);
  validate(!subject || subjects.has(subject), label + ' subject must be pharmacology or pathophysiology.');
  validate(!ref || Object.hasOwn(bank.sources, ref), label + ' has an unknown reference key.');

  const changedChoices = previous && (letters[previous.answer] !== answer
    || choices.some((choice, index) => choice !== previous.choices[index]));
  const answerRevision = changedChoices ? randomUUID() : previous?.answerRevision;
  return {
    id: previous?.id ?? (id || 'user-' + randomUUID()),
    topic,
    type: caseQuestion || previous?.type === 's' ? previous.type : context ? 'c' : 'm',
    context,
    prompt,
    options: Object.fromEntries(choices.map((choice, index) => [letters[index], choice])),
    answer,
    why,
    zh,
    ...(subject ? { subject } : {}),
    ...(ref ? { ref } : {}),
    ...(answerRevision ? { answerRevision } : {}),
  };
}

function questionSignature(question, choices) {
  const normalize = value => value.trim().replace(/\s+/g, ' ').toLowerCase();
  return JSON.stringify([
    question.topic,
    question.type,
    normalize(question.context),
    normalize(question.prompt),
    choices.map(normalize).sort(),
  ]);
}

function save(change) {
  return queueBankWrite(async () => {
    const edits = await readQuestionEdits();
    const bank = await loadBank(edits);
    const result = change(edits, bank);
    const nextBank = await loadBank(edits);
    await writeQuestionEdits(edits);
    return { ...result, bank: nextBank };
  });
}

export function addQuestions(input) {
  const inputs = Array.isArray(input) ? input : [input];
  validate(inputs.length > 0, 'The JSON file needs at least one question.');
  return save((edits, bank) => {
    const ids = new Set(bank.questions.map(question => question.id));
    const signatures = new Set(bank.questions.map(question => questionSignature(question, question.choices)));
    const added = inputs.map((item, index) => {
      const label = 'Question ' + (index + 1);
      const record = toRecord(item, bank, label);
      const signature = questionSignature(record, Object.values(record.options));
      validate(!ids.has(record.id), label + ' uses an ID already in the bank.', 409);
      validate(!signatures.has(signature), label + ' matches a question already in the bank.', 409);
      ids.add(record.id);
      signatures.add(signature);
      return record;
    });
    edits.questions.push(...added);
    return { ids: added.map(item => item.id) };
  });
}

export function editQuestion(id, input) {
  validate(isObject(input), 'Supply the question and its edit version.');
  return save((edits, bank) => {
    const current = bank.questions.find(question => question.id === id);
    validate(current, 'This question is no longer in the bank.', 404);
    validate(input.version === current.editVersion, 'This question changed in another view. Refresh the app before editing it again.', 409);
    const record = toRecord(input.question, bank, 'Question', current);
    if (input.caseContext !== undefined) {
      validate(Object.hasOwn(bank.cases, current.type), 'Only shared-case questions have a shared context.');
      const context = readText(input.caseContext, 'Shared case context', 24000, true);
      if (context !== bank.cases[current.type].context) edits.caseContexts[current.type] = context;
    }
    const index = edits.questions.findIndex(question => question.id === id);
    if (index === -1) edits.questions.push(record);
    else edits.questions[index] = record;
    return { ids: [id], answerReset: current.answerRevision !== record.answerRevision };
  });
}
