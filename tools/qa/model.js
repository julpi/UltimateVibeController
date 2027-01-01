// A model that does as it is told, for the real Claude Code to talk to: no account, no network, and the
// same answer every time. It understands the prompts of checks.js:
//
//   ... shell command: <command>     runs it with Bash, then says "Done."
//   ... question: <question>         asks it with AskUserQuestion, with two choices
//   anything else                    says "Nothing to do."
const http = require('node:http');

const textOf = m => (typeof m.content === 'string' ? m.content : m.content.filter(c => c.type === 'text').map(c => c.text).join('\n'));

function answer({ messages, tools = [] }) {
  const say = text => [{ type: 'text', text }];
  const can = name => tools.some(t => t.name === name);
  // What came since its last answer; Claude Code may add notes of its own after the prompt.
  const since = messages.slice(messages.findLastIndex(m => m.role === 'assistant') + 1);
  if (since.some(m => Array.isArray(m.content) && m.content.some(c => c.type === 'tool_result'))) return say('Done.');
  const asked = since.map(textOf).join('\n');
  const [, command] = /shell command: (.+)/.exec(asked) || [];
  if (command && can('Bash')) return [{ type: 'tool_use', name: 'Bash', input: { command, description: 'As asked' } }];
  const [, question] = /question: (.+)/.exec(asked) || [];
  if (question && can('AskUserQuestion')) {
    const options = ['Postgres', 'SQLite'].map(label => ({ label, description: label }));
    return [{ type: 'tool_use', name: 'AskUserQuestion', input: { questions: [{ question, header: 'Choice', multiSelect: false, options }] } }];
  }
  return say('Nothing to do.');
}

function events(model, n, blocks) {
  const out = [['message_start', { message: { id: `msg_${n}`, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } }]];
  blocks.forEach((b, index) => {
    const text = b.type === 'text';
    out.push(
      ['content_block_start', { index, content_block: text ? { type: 'text', text: '' } : { type: 'tool_use', id: `toolu_${n}_${index}`, name: b.name, input: {} } }],
      ['content_block_delta', { index, delta: text ? { type: 'text_delta', text: b.text } : { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } }],
      ['content_block_stop', { index }],
    );
  });
  const why = blocks.some(b => b.type === 'tool_use') ? 'tool_use' : 'end_turn';
  return [...out, ['message_delta', { delta: { stop_reason: why, stop_sequence: null }, usage: { output_tokens: 20 } }], ['message_stop', {}]];
}

async function startModel() {
  let n = 0;
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const d of req) body += d;
    const { pathname } = new URL(req.url, 'http://model');
    if (req.method !== 'POST' || pathname !== '/v1/messages') {
      res.writeHead(pathname.endsWith('/count_tokens') ? 200 : 404, { 'content-type': 'application/json' });
      res.end('{"input_tokens":10}');
      return;
    }
    const q = JSON.parse(body);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const [type, data] of events(q.model, ++n, answer(q))) res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    res.end();
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    stop() { server.closeAllConnections(); server.close(); },
  };
}

module.exports = { startModel, answer };
