# This fork

Jules's fork of [DandanITman/UltimateVibeController](https://github.com/DandanITman/UltimateVibeController).
This file exists only on this fork's `main`; it is never part of a pull request to the original.

## Remotes

| Remote | Points to | Notes |
|---|---|---|
| `origin` | `julpi/UltimateVibeController` | this fork; everything is pushed here |
| `upstream` | `DandanITman/UltimateVibeController` | the original; fetch only, push is disabled |

## Branches

| Branch | Role |
|---|---|
| `main` | The stable build. Pull requests merge here, one by one, once tried on the pad. Checked out in `~/Sviluppo/personal/UltimateVibeController`. |
| `develop` | The integration build, for testing: `main` plus every open pull request. Made by `tools/develop.js`, which replaces it each time. Never base work on it. |
| `upstream-main` | Mirror of the original's `main`. Fast-forward only, never commit to it. Tracks `upstream/main`, pushes to `origin`. |
| `feature/<name>` | One change each. Branch from `upstream-main` if it may be proposed upstream, from `main` if it is personal. |
| `pr/<name>` | A clean copy of a change for a pull request to the original: cut from `upstream-main`, only what the PR proposes. |

Do not use GitHub's "Sync fork" button: it would merge the original into the fork's `main` behind your back.

## The integration build

`node tools/develop.js` merges every open pull request of this fork onto `main`, runs all the tests, and pushes the result as `develop`.
One that conflicts or makes a test fail is left out and named; `develop.json` in the build lists what is in it and what is not.
Pull requests opened from someone else's copy are never taken in, because this build runs with the right to press keys.

- A conflict between two pull requests: leave both branches alone. Run it with `--stop`, settle the conflict in the folder it names, commit there, and run it again. The answer is remembered for the next builds, on any computer, for as long as the lines in question stay the same.
- A test or a change that only the combination needs: commit it in that same folder and pass the commit with `--fix`. It goes on top of every later build, until `main` has it.
- Once one of the two is merged into `main`, the other takes `main` in and settles it for good.

## Switch the deck between the two

In the worktree the deck runs from (`.claude/worktrees/rc-control`):

```bash
node tools/switch.js develop    # or main; the same command again takes its newest version
node tools/switch.js status
```

If that worktree's version has no `tools/switch.js`, run it from another checkout and name the worktree: `node tools/switch.js develop <folder>`.

It restarts the deck. Code, login item, status hook, `deck-link` plugin and `config.json` go together, and the choice stays after a login.
If the new build does not start, everything is put back.
It says so when `claude rc` has to be restarted too.

## Make a change

Work in a worktree so the running deck is not touched until the change is done:

```bash
git worktree add -b feature/<name> .claude/worktrees/<name> upstream-main   # or main
ln -s "$PWD/node_modules" .claude/worktrees/<name>/node_modules   # share the main checkout's dependencies
cd .claude/worktrees/<name>
# edit, test with `node tools/faces.js --demo` or by stopping the deck and running `npm start`
git push -u origin feature/<name>
```

Then, back in the main checkout:

```bash
git merge --no-ff feature/<name> && git push
launchctl kickstart -k gui/$(id -u)/com.vibecontroller.deck   # reload the deck
```

Worktrees live in `.claude/worktrees/` inside the main checkout (ignored by git), as in the AgileOps repos. Tear one down with `trash .claude/worktrees/<name> && git worktree prune` (Trash, never `rm`).

## Review before a merge

Every pull request, and every later change to it, is reviewed by someone other than its author: a person or another agent. The status `review` on its last commit says it passed.
Today that is Codex (GPT-6.3-Astra, `low` effort): `node tools/review.js <number>` runs one round, on the Mac where the Codex plugin for Claude Code is signed in.
Another reviewer's result is recorded with `--by <name> --at <base commit>...<commit>` and `--passed` or `--findings <file>`.
Claude writes the changes, so no Claude session counts as a reviewer, and Claude records a person's review only when that person said so. GitHub's own approvals are not used: everything is opened from one account, and GitHub lets nobody approve their own pull request.

- Critical, high and medium findings block. Low ones are listed and do not.
- The author fixes a finding or answers it: `--replies <file>` gives Codex the answers in the next round.
- The third round ends it. Claude fixes what is real in it, and says what was done about each finding, or why it stays: `--settled <file> --at <base commit>...<commit>`. That sets the status without another round. Anything pushed later is a new change. `--more` gives three more rounds, when Jules asks for them.
- Taking in `main` keeps a pass as long as git merges it by itself. Anything else pushed, a conflict settled by hand too, needs a new review.
- One based on another pull request gets `review into <branch>` instead. Once it targets `main`, run the command again for `review`.
- A pull request from someone else's copy is not reviewed here.

The rounds and findings are kept in `.git/reviews/<number>.json` of the main checkout; only the status goes on GitHub.

## QA before a merge

After the review, the feature a pull request changes is used as a person would: `npm run qa -- <number> --feature "<what changed>" --checks "<words>"`, on the Mac where Claude Code is signed in (see "QA of a change" in README.md).
The status `qa` on its last commit says whether it passed. GitHub does not ask for it, so look at it yourself before merging.

- Name only the checks that bear on the feature. A change that adds something brings its own check.
- On the simulator, or on the real pad with `--on pad`. That one needs the deck stopped, so Jules has to say yes each time.
- `--full` is for a release, and only when Jules asks for it.

## Take the original's new work

```bash
git fetch upstream
git switch upstream-main && git merge --ff-only upstream/main && git push && git switch main
git log --oneline main..upstream-main     # what is new
git merge upstream-main && git push       # merge, never rebase: main is published
launchctl kickstart -k gui/$(id -u)/com.vibecontroller.deck
```

Rebase only unpublished or PR feature branches onto `upstream-main`, never `main`.

## Propose a change upstream

Open the PR from a `feature/` branch that was cut from `upstream-main`, with `--repo DandanITman/UltimateVibeController --head julpi:feature/<name>`.
Open:
- [#4](https://github.com/DandanITman/UltimateVibeController/pull/4) `claudeShortcuts` overrides.
- [#5](https://github.com/DandanITman/UltimateVibeController/pull/5) rounded caps on light keys (`pr/rounded-keycaps`).
- [#6](https://github.com/DandanITman/UltimateVibeController/pull/6) optional dimming, `dimUnavailable` (`pr/dim-unavailable-keys`).
- [#7](https://github.com/DandanITman/UltimateVibeController/pull/7) follow the front app on macOS (`pr/follow-front-app-mac`).
- [#8](https://github.com/DandanITman/UltimateVibeController/pull/8) Codex shipped as ChatGPT.app (`pr/codex-chatgpt-app`, on #7).
- [#9](https://github.com/DandanITman/UltimateVibeController/pull/9) `pageCycle`; New and Voice open a closed app (`pr/page-cycle-setting`, on #8).
- [#10](https://github.com/DandanITman/UltimateVibeController/pull/10) model and effort kept while an app is closed (`pr/closed-app-picks`, on #9).

Kept in this fork only: green and red borders with static glow on Approve and Reject, and the A badge for auto mode.

## Local config

`~/Library/Application Support/ClaudeDeck/config.json` holds `{ "claudeShortcuts": { "dictate": "%#d" } }`, because this Mac's Claude app uses Option+Cmd+D for dictation.
The deck runs on its own Node in `~/Library/Application Support/UltimateVibeController-node/`, the only binary with Accessibility.

## Design vocabulary

- **Hold mark**: a short vertical bar (8 x 25 px, as wide as a working dot and as long as three
  touching) inside the right edge of every key with a hold. It takes the key's border colour
  (Reject red, a slot's state colour) and is grey otherwise; faint at rest, bright once a press
  becomes a hold (0.7 s), faint again past `holdCancelMs` (5 s), where releasing cancels.
- **Key states**: default; greyed out (60% black veil, can't act now); click = green tint for a
  moment on release; **armed** = amber tint over the whole key while a hold is active (0.7 s up to
  `holdCancelMs`), then the green click tint on release; past `holdCancelMs` the hold is cancelled
  and the key goes back to its default look.
- **Greyed out but holdable**: a greyed-out key whose hold still works (Reject: held, it clears
  the message box) keeps its hold mark bright on top of the veil, so you can see the hold is there.
Words Jules uses for the key faces, so every session reads them the same way:

- **glow**: the top-edge light of a session slot, a radial gradient (`cx 50% cy 0% r 110%`) from a colour to transparent. Two kinds:
  - **static glow**: steady. A waiting slot (yellow) and an error slot (red) at 0.5 opacity, a done slot (green) at 0.42, and Approve and Reject in green and red at 0.5 while they can act.
  - **blinking glow**: alternates between 0.5 and 0.26 on each animation tick. Only a working slot (blue) has it.
- **rounded cap**: every light key is a rounded rectangle matching the slot border (`x 3, y 3, rx 16`), not a full square.
- **greyed out**: a key that can do nothing right now sits under a 60% black veil. Presses still go through.
- **A badge**: the white circle with an "A" on the Page key's app chip, meaning auto mode (following the app in front). Pinned to one app, the chip shows the name alone.

## Gestures

Every control supports single, double, triple and long press (see `gestures` in the README).
The pad reports one round button at a time, so two buttons held together cannot be detected;
the knob's triple press sets off the Easter egg instead (fireworks, or the screens shatter).

## Menu bar (macOS)

`src/menubar/DeckMenu.swift`, built by the deck into `~/Library/Application Support/ClaudeDeck/menubar/DeckMenu`.
Launch at login uses `launchctl enable/disable`; Quit uses `launchctl bootout`. See README, Menu bar.
