const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const { buildPrompt, createAssistantReply } = require('../lib/chat');
const { generateAssistantResponse } = require('../lib/model');
const { extractPdfChunks, keywords, relevance, passageReply, NO_DOCUMENT_EVIDENCE } = require('../lib/documentText');

test('real PDF extraction preserves physical page numbers', async () => {
  const { pageCount, chunks } = await extractPdfChunks(fs.readFileSync(require.resolve('../../tests/fixtures/alex-classroom-plan.pdf')));
  assert.equal(pageCount, 3);
  assert.deepEqual(chunks.filter(chunk => chunk.text.includes('quiet testing room')).map(chunk => chunk.page), [3]);
});

test('keyword gate abstains on common words, a name alone, and unsupported specifics', () => {
  const terms = keywords('For classroom tests, Alex may use the quiet testing room');
  assert.ok(relevance('Which room can Alex use for classroom tests?', terms));
  for (const question of ['What does the document say?', 'What can Alex use?', 'What is Alex’s favorite lunch?',
    'Which room can Alex use for swimming lessons?', 'Can Alex use the room for classroom tests every Friday?']) {
    assert.equal(relevance(question, terms), 0, question);
  }
  assert.equal(passageReply(null), NO_DOCUMENT_EVIDENCE);
});

test('local PDF passages are excluded from ordinary generation history', () => {
  const prompt = buildPrompt({ sender: 'user', text: 'Hello' }, {}, [
    { sender: 'bot', kind: 'chat', text: 'PRIVATE PDF PASSAGE', documentReply: true },
    { sender: 'user', kind: 'chat', text: 'PRIVATE DOCUMENT QUESTION', searchDocuments: true },
    { sender: 'user', kind: 'chat', text: 'Ordinary chat' },
  ]);
  assert.doesNotMatch(prompt, /PRIVATE/);
  assert.match(prompt, /Ordinary chat/);
});

test('document question authorization and retrieval happen before mode selection; mock never reads a key or constructs a provider', async () => {
  const events = [];
  const passage = { text: 'For classroom tests, Alex may use the quiet testing room',
    documentId: 'document', chunkId: 'chunk-1', documentName: 'Fictional plan', page: 3 };
  const options = { environment: { AI_MODE: 'mock', FUNCTIONS_EMULATOR: 'true' },
    apiKey: () => assert.fail('must not read key'), createClient: () => assert.fail('must not create provider') };
  const dependencies = {
    rateLimit: () => events.push('rate'),
    load: async () => { events.push('authorize'); return { question: { childId: 'child', sender: 'user', kind: 'chat',
      text: 'Which room can Alex use?', searchDocuments: true }, questionnaire: {}, history: [] }; },
    retrieve: async (uid, childId) => { events.push('retrieve'); assert.equal(uid, 'owner'); assert.equal(childId, 'child'); return passage; },
    generate: (prompt, uid, childId, messageId, evidence) => { events.push('mode'); return generateAssistantResponse(prompt, options, evidence); },
  };
  assert.equal(await createAssistantReply('owner', { childId: 'child', messageId: 'ask' }, dependencies), passageReply(passage));
  assert.deepEqual(events, ['rate', 'authorize', 'retrieve', 'mode']);
  events.length = 0;
  await assert.rejects(createAssistantReply(undefined, { childId: 'child', messageId: 'ask' }, dependencies), { code: 'unauthenticated' });
  assert.deepEqual(events, []);
  await assert.rejects(generateAssistantResponse('unused', { ...options, environment: { AI_MODE: 'live' } }, passage),
    error => error.diagnostic === 'local_documents_require_mock');
});
