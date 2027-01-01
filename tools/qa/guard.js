// What a Claude that QA starts may do on this computer, asked before every tool it uses and whatever
// permission mode it is in: a PreToolUse hook (`guarded` below). It is refused here before the request can
// reach the pad, so an Approve pressed by mistake, or by a tester that was talked into it, lets nothing
// else through. Anything unclear is refused.
//
//   node guard.js RULES.json     the tool on stdin; exit code 0: it may be asked for, 2: refused
//
// RULES.json, which only QA writes:
//   { "commands": ["touch x"], "in": DIR }     the session under test: these very commands, in that folder, and
//                                              only ones of the form of TASK, whoever wrote the list
//   { "pad": DIR }                             the tester: ./pad, and reading what is in its folder
const fs = require('node:fs');
const path = require('node:path');

const real = p => { try { return fs.realpathSync(p); } catch { return ''; } };
const TEXTS = '(?:pr\\.md|README\\.md|change\\.diff)';
const WORD = '(?:\'[^\'\\n]*\'|"[^"$`\\\\\\n]*"|[\\w.,:=?+-]+)';
const PAD = `\\./pad(?: +${WORD})*`;
const GREP = `grep(?: +-[inwEFc]+| +-[ABCm] ?\\d+)* +(?!['"]?-)${WORD}(?: +${TEXTS})+`;
const ONE = `(?:${PAD}|${GREP}|sleep \\d(?:\\.\\d+)?)`;
// One after the other, without anything else the shell would work out.
const TESTING = new RegExp(`^${ONE}(?: *(?:&&|;|\\n) *${ONE})*$`);

const NAME = '[a-z0-9][a-z0-9-]{0,30}';
const TASK = new RegExp(`^touch ${NAME}(?:; sleep \\d{1,2}; touch ${NAME})?$`);
const ONLY = 'this session may only run the command it was asked for, as it was given';

// Why it may not, or '' when it may.
function refuse(rules, { tool_name: tool, tool_input: input = {}, cwd = '' }) {
  if (rules.pad) {
    const folder = real(rules.pad);
    if (tool === 'StructuredOutput') return '';
    if (!folder || real(cwd) !== folder) return 'only in your own folder';
    if (tool === 'Read') return real(path.resolve(cwd, String(input.file_path))).startsWith(folder + path.sep) ? '' : 'only files in your folder';
    if (tool !== 'Bash' || input.run_in_background) return 'only ./pad, and reading the files in your folder';
    return TESTING.test(String(input.command).trim()) ? ''
      : 'only ./pad commands, one after the other with ; or &&, and grep WORDS pr.md or README.md. No pipes, loops, variables or other files';
  }
  if (tool === 'AskUserQuestion') return '';
  const asked = tool === 'Bash' && !input.run_in_background && TASK.test(input.command) && (rules.commands || []).includes(input.command);
  return asked && rules.in && real(cwd) === real(rules.in) ? '' : ONLY;
}

// What starts a Claude under these rules. No node, no file or a fault in here refuses too.
const quote = s => `'${s.replaceAll("'", "'\\''")}'`;
const guarded = rules => ['--settings', JSON.stringify({
  hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: `${[process.execPath, __filename, rules].map(quote).join(' ')} || exit 2` }] }] },
})];

if (require.main === module) {
  let why = 'refused';
  try { why = refuse(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')), JSON.parse(fs.readFileSync(0, 'utf8'))); } catch (e) { why = `refused: ${e.message}`; }
  if (why) console.error(why);
  process.exitCode = why ? 2 : 0;
}

module.exports = { refuse, guarded, ONLY };
