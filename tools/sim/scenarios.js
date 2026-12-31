// Sessions to begin with. All made up, so a picture of them can be shown to anyone.
const claude = (id, title, project, state, ago, more) => ({ id, title, project, state, ago, ...more });

const SCENARIOS = {
  busy: {
    open: 'login',
    sessions: [
      claude('login', 'Fix the login redirect', 'web-client', 'input', 2, { tool: 'Bash', summary: 'npm run migrate', effort: 'high' }),
      claude('hid', 'Port the driver to raw HID', 'pad', 'working', 4, { effort: 'xhigh' }),
      claude('search', 'Speed up the search page', 'web-client', 'done', 11, { model: 'claude-sonnet-5-5', effort: 'medium' }),
      claude('assets', 'Rebuild the asset bundle', 'game', 'error', 26),
      claude('nightly', 'Nightly dependency check', 'api-server', 'working', 1, { rc: true }),
      claude('changelog', 'Tidy the changelog', 'docs-site', 'seen', 95, { model: 'claude-haiku-4-5', effort: 'low' }),
      claude('invoice', 'Add the invoice export', 'api-server', 'done', 140),
      claude('tests', 'Make the tests faster', 'pad', 'idle', 180),
    ],
  },
  quiet: {
    open: 'search',
    sessions: [
      claude('search', 'Speed up the search page', 'web-client', 'done', 3),
      claude('changelog', 'Tidy the changelog', 'docs-site', 'seen', 50),
    ],
  },
  empty: { sessions: [] },
};

module.exports = { SCENARIOS };
