import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { loadBank } from './bank.mjs';
import { addQuestions, editQuestion, QuestionRequestError } from './question-writes.mjs';
import { organizeChapters } from './chapter-writes.mjs';

const routes = new Map([
  ['/', ['./public/index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['./public/index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['./public/app.js', 'text/javascript; charset=utf-8']],
  ['/question-editor.js', ['./public/question-editor.js', 'text/javascript; charset=utf-8']],
  ['/chapter-organizer.js', ['./public/chapter-organizer.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['./public/styles.css', 'text/css; charset=utf-8']],
  ['/guides/cardiovascular.pdf', ['../../tex-project/pharma_cardiovascular-system_midterm/build/cardiovascular-reference-bilingual.pdf', 'application/pdf']],
  ['/guides/midterm.pdf', ['../../tex-project/pharma_respiratory-and-gastrointestinal-and-urinary-system_midterm/build/midterm-review.pdf', 'application/pdf']],
  ['/guides/respiratory-sample.jpg', ['../../tex-project/pharma_respiratory-and-gastrointestinal-and-urinary-system_midterm/pharma_respiratory-system_sample-questions.jpg', 'image/jpeg']],
  ['/guides/sample-01.pdf', ['./sample-01.pdf', 'application/pdf']],
]);

const staticHeaders = { 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' };
const jsonType = 'application/json; charset=utf-8';
const textType = 'text/plain; charset=utf-8';
const jsonLimit = 2 * 1024 * 1024;

function respond(request, response, status, type, payload, headers = {}) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  response.writeHead(status, {
    ...staticHeaders,
    'Content-Type': type,
    'Content-Length': body.length,
    ...headers,
  });
  response.end(request.method === 'HEAD' ? undefined : body);
}

function respondJson(request, response, status, payload) {
  respond(request, response, status, jsonType, JSON.stringify(payload), { 'Cache-Control': 'no-store' });
}

async function readQuestionRequest(request, port) {
  const { host, origin } = request.headers;
  const suffix = port === 80 ? '' : ':' + port;
  if (!['127.0.0.1' + suffix, 'localhost' + suffix].includes(host)
    || (origin && origin !== 'http://' + host)) {
    throw new QuestionRequestError(403, 'Open the local app to make changes to the bank.');
  }
  const type = request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase();
  if (type !== 'application/json') throw new QuestionRequestError(415, 'Send the question data as JSON.');
  if (Number(request.headers['content-length']) > jsonLimit) {
    throw new QuestionRequestError(413, 'Question files can be up to 2 MiB.');
  }

  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length <= jsonLimit) chunks.push(chunk);
  }
  if (length > jsonLimit) throw new QuestionRequestError(413, 'Question files can be up to 2 MiB.');
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw new QuestionRequestError(400, 'The question file is not valid JSON.');
  }
}

async function handleBankWrite(request, response, method, edit, port) {
  if (request.method !== method) {
    respond(request, response, 405, textType, 'Method not allowed.', { Allow: method });
    return;
  }

  try {
    const payload = await readQuestionRequest(request, port);
    const result = await edit(payload);
    respondJson(request, response, method === 'POST' ? 201 : 200, result);
  } catch (error) {
    if (error instanceof QuestionRequestError) {
      respondJson(request, response, error.status, { error: error.message });
    } else {
      console.error(error);
      respondJson(request, response, 500, { error: 'Unable to save changes to the local question bank.' });
    }
  }
}

const server = createServer(async (request, response) => {
  const pathname = request.url.split('?', 1)[0];
  const editRoute = /^\/api\/questions\/([a-z][a-z0-9-]*)$/.exec(pathname);
  if (pathname === '/api/chapters') {
    await handleBankWrite(request, response, 'PUT', organizeChapters, server.address().port);
    return;
  }
  if (pathname === '/api/questions' || editRoute) {
    const write = editRoute ? payload => editQuestion(editRoute[1], payload) : addQuestions;
    await handleBankWrite(request, response, editRoute ? 'PUT' : 'POST', write, server.address().port);
    return;
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    respond(request, response, 405, textType, 'Method not allowed.', { Allow: 'GET, HEAD' });
    return;
  }

  if (pathname === '/api/bank') {
    try {
      const data = await loadBank();
      respondJson(request, response, 200, data);
    } catch (error) {
      respondJson(request, response, 500, { error: error.message });
    }
    return;
  }

  const route = routes.get(pathname);
  if (!route) {
    respond(request, response, 404, textType, 'Page not found.');
    return;
  }
  try {
    const [file, type] = route;
    const body = await readFile(new URL(file, import.meta.url));
    respond(request, response, 200, type, body);
  } catch (error) {
    const status = error.code === 'ENOENT' ? 404 : 500;
    respond(request, response, status, textType, status === 404 ? 'File not found in the workspace.' : 'Unable to read the file.');
  }
});

try {
  await loadBank().then(bank => {
    if (process.argv.includes('--check')) {
      const extended = bank.questions.filter(question => question.extended).length;
      console.log(bank.questions.length + ' questions, ' + bank.chapters.length + ' chapters, '
        + extended + ' extended-case questions, ' + bank.practiceIds.length + ' in Mixed practice.');
    }
  });
  if (!process.argv.includes('--check')) {
    const port = Number(process.env.PORT || 3000);
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('PORT must be an integer from 0 to 65535.');
    server.on('error', error => {
      console.error(error.code === 'EADDRINUSE' ? 'Port ' + port + ' is already in use.' : error.message);
      process.exitCode = 1;
    });
    server.listen(port, '127.0.0.1', () => {
      console.log('Pharmacology Midterm Practice is available at http://127.0.0.1:' + server.address().port + '/');
    });
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
