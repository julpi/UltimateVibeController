// Writes the README's tables of buttons and actions from the code (npm run readme). `npm test` fails
// while the README has other ones.
const fs = require('node:fs');
const path = require('node:path');
const B = require('../src/buttons');
const { ACTIONS } = require('../src/actions');
const { TEXTS } = require('../src/locale');

const name = face => TEXTS.en[`button.${face}`];
const code = s => `\`${s}\``;
const row = cells => `| ${cells.join(' | ')} |`;
const table = (head, rows) => [row(head), `|${head.map(() => '---|').join('')}`, ...rows.map(row)].join('\n');
const PRESS = { single: 'tap', double: 'double', triple: 'triple', long: 'hold' };
const WHERE = { key: 'keys', round: 'round buttons' };

function tables() {
  return {
    buttons: table(['Button', '`face`', 'Goes on', 'How many', 'Presses to begin with', 'Can also have'], Object.entries(B.BUTTONS).map(([face, b]) => [
      name(face), code(face), b.on.map(k => WHERE[k]).join(', '), b.many ? 'any number' : 'one',
      Object.entries(b.presses).map(([g, a]) => `${PRESS[g]}: ${code(a)}`).join(', ') || 'none', B.decorations(face).map(code).join(', '),
    ])),
    widgets: table(['Widget', '`face`', 'How many'], Object.entries(B.WIDGETS).map(([face, w]) => [name(face), code(face), w.many ? 'any number' : 'one'])),
    actions: table(['Action', 'What it does', 'Face'], Object.entries(ACTIONS).map(([id, a]) => [
      code(id), a.description + ((a.needs || []).includes('slot') ? ' Needs `slot`.' : ''), a.face,
    ])),
  };
}

// The README with these tables in their places: between "table:<name>" and "/table".
const withTables = readme => Object.entries(tables()).reduce(
  (text, [id, t]) => text.replace(new RegExp(`(<!-- table:${id} -->\\n)[\\s\\S]*?(<!-- /table -->)`), (_, open, close) => `${open}\n${t}\n\n${close}`), readme);

if (require.main === module) {
  const file = path.join(__dirname, '../README.md');
  fs.writeFileSync(file, withTables(fs.readFileSync(file, 'utf8')));
}

module.exports = { tables, withTables };
