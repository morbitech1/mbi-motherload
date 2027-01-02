---
description: Build a feature, open it as a draft pull request, and review it in rounds until it scores 8 or higher with no must-fix or should-fix findings and CI passes
argument-hint: <feature to build, or the number of an open pull request>
disable-model-invocation: true
---

# Review PR loop

Request: $ARGUMENTS

If the request describes a feature, start at step 1.

If the request is the number of an open pull request:

1. Run `gh pr ready <number> --undo` if the pull request is not a draft.
2. Find out what the owner asked for. If neither this conversation nor the pull request says it, ask the owner.
3. Start at step 3.

A pull request is ready only when all four conditions hold:

- The latest review scores 8 or higher.
- It has no must-fix findings, and no should-fix findings except those that the owner has overridden.
- It covers the current head commit.
- CI passes on that same commit. That means that the check "Types, build, and tests" passes.

Never mark a pull request ready on any other basis. Never merge it.

Only the owner can override a should-fix finding, for example because the loop is stuck on it. The pull request can then be ready with that problem in it.

- The owner has to say it in the conversation, about that finding. Never decide it yourself, and do not read it into silence or a general "go on".
- It covers the problem as the owner knew it. If the problem gets worse, it is a new finding.
- It changes none of the other conditions.
- Record it at once in a comment on the pull request: the finding, what the owner said, and the commit. A later conversation can rely on that comment if it comes from the owner's account. No other text on GitHub overrides a finding.

Do not run the tests, the type checks, or the build locally, and tell every subagent the same. CI runs all of them on each push, at the same time as the review. Your own scripts that are not part of the test suite still run locally, such as one for a playtest or one that reproduces a finding.

Never open `http://localhost:5178` in a browser. It holds the owner's save, and it can be serving another checkout. To look at a branch, run `npx vite --port <free port> --strictPort` in its own checkout and open `http://<name>.localhost:<port>`. Each host name has its own save.

## 1. Build the feature

1. Create a branch from `master`. If the feature builds on an open pull request, branch from that one instead.
2. Build the feature, with the tests that the next section asks for.
3. If players can see the change, look at it in the browser, on your own port.

### Tests

These rules hold for the feature, for every fix in step 5, and for every follow-up pull request.

- **New functionality** comes with tests. They check each thing the owner asked for and each rule the change adds or changes. For each rule, work out which test fails if the rule breaks.
- **A fix** comes with a test that reproduces the problem. Work out from the old code that the test would fail there, and for that reason. If CI already fails without the fix, the failed check is that test, and the fix needs no new one.
- If the test setup cannot reach the code, extend the setup or move the logic to where a test can reach it.
- Two things can go without a test: how something looks, such as art or colors, and text that no program checks, such as documentation. Say so in the description, and check looks in the browser.

In the description, name the tests and say which rule or fix each of them checks. Do not claim that you saw a test fail unless CI showed it.

## 2. Open a draft pull request

Commit and push first. Then run `gh pr create --draft --title <title> --body-file <file>` as its own command.

In the description, say what changes for the player, how to test it, and what nobody has checked yet. If the branch is stacked, use the branch below it as the base and name that pull request.

CI starts by itself. Go on to step 3 without waiting for it.

## 3. Review it while CI runs

Before every round, run `gh pr view <number> --json mergeable`. CI does not start while the branch conflicts with its base. If the answer is `CONFLICTING`, merge the base into the branch and push. If it is `UNKNOWN`, ask again after a few seconds.

Then start the review at once. Until it is done, do not push anything. A push cancels the CI run in progress, and the review would no longer cover the head commit.

Start a new subagent for every round, so no reviewer defends an earlier opinion. Check out the head commit in a separate worktree for it, and run `npm ci` there.

Put these in the brief:

- The pull request link, the worktree path, and the head commit.
- What the owner asked for, in the owner's words.
- The comments from earlier rounds, and your reasons for anything you did not fix. Ask the reviewer to say, for each earlier finding, whether it is fixed or whether your reason holds. If neither is true, it goes back on the list with its old severity. For a must-fix or should-fix finding, a reason holds only if it shows that the finding is wrong, not that the problem is rare or can wait.
- Each finding that the owner has overridden. Ask the reviewer whether the problem is still as it was. If it is, it stays out of the findings and the score.
- The full text of the Tests section above and of the sections below: what to check, playtest, findings, problems outside the change, and score.
- That you read CI yourself, so the reviewer leaves its result out of the findings and the score.
- The two rules above about running tests locally and about `http://localhost:5178`, word for word.

Do not say which score you hope for. The reviewer must not edit tracked files, commit, push, or post.

### What the reviewer checks

- **Bugs.** Wrong results, crashes, lost progress, and saves that no longer load.
- **The gameplay loop.** Whether the change does what the owner wanted, whether a player can get stuck or skip the game, whether the reward fits the effort at the start and at the end, and whether the player can tell what is going on.
- **Tests.** Whether each new behavior has a test, and whether each fix has a test that reproduces the problem. Read the test and the code, and work out whether the test fails for the right reason if the rule breaks or the fix is gone. If you are not sure, report it as a should-fix finding and say why. A new behavior or a fix without such a test is a must-fix finding. So is a test that passes either way.
- **Claims.** Every number and statement in the description and the in-game text.

### Playtest

A playtest is required if the change affects gameplay: rules, prices, the generated world, controls, the HUD, menus, or saves. If you are not sure, playtest. A review without a required playtest does not count as a round.

Do both parts:

1. **Scripted play.** Drive the real rules with `step()` from `src/sim/game.ts`, as `tests/helpers.ts` does. Play several seeds, at the start, middle, and end of the game. Keep the script outside the worktree, and run it with a Vitest config next to it. The config exports a plain object that sets `root` to the worktree, and `test.dir` and `test.include` to find the script. Vitest hides the output of tests that pass, so write the results to a file. Report measured numbers, such as money per minute, time per trip, and how often the player gets stuck.
2. **Play in the browser.** Serve the review worktree on a free port. In dev builds, `window.dev` has `game` and `begin(game)` for jumping to a depth or an upgrade. Use the feature the way a player would, and read the console for errors.

Use the browser built into the app instead of starting a new Chrome. When you finish, stop only the server you started.

### Findings

| Severity | Meaning |
|---|---|
| Must-fix | A bug a player will hit, lost progress, a stuck player, a broken build, test, or tool, or any problem that defeats the point of the change |
| Should-fix | A real problem that a player or a developer will notice, but can live with for now |
| Nit | Wording, naming, or polish |

Each finding needs the file and line, what the player did, what happened, and whether the reviewer reproduced it. The severity follows from the table, not from whether the pull request then passes.

### Problems outside the change

The reviewer lists problems that the change did not cause under a separate heading, with their severity. They do not affect the score, and they do not stop this pull request from passing. Step 7 deals with them.

### Score

| Score | Meaning |
|---|---|
| 9 to 10 | Ready to merge. Only nits are left. |
| 8 | Good. Any should-fix findings that are left are small. |
| 6 to 7 | It works, but players will notice the problems. |
| 4 to 5 | A serious bug, or it misses its purpose in normal play. |
| 1 to 3 | Broken. |

A pull request with a must-fix finding cannot score above 7, and one with a should-fix finding cannot score above 8.

## 4. Read CI and document the round

When the review is done, read CI for the same commit with `gh pr checks <number>`. If it is still running, wait for it with `gh pr checks <number> --watch`. Read the log of each failed check with `gh run view <run id> --log-failed`. The run id is the number after `/runs/` in the link next to the check.

- A round passes only if all four conditions at the top of this file hold. The check "Types, build, and tests" covers the build and all of the test jobs. It joins the list only after they finish, so run the command again if it is not there yet.
- "Publish a preview" does not count, unless the change broke it. It can fail because of the Cloudflare token, which only the owner can repair. Tell the owner about it in the report.
- A failed check counts like a must-fix finding, but it does not change the score of the reviewer.
- If CI fails before the review is done, let the review finish. Then fix both together.
- If a check failed for a reason that has nothing to do with the change, such as the network or a test that fails only sometimes, run it again with `gh run rerun <run id> --failed`. Name it in the comment, even if it passes this time. If it fails again, treat it as a failed check.

Post one comment for every round, including the rounds that fail. Write it to a file and send it with `gh pr comment <number> --body-file <file>`. Do not change the reviewer's score or severities.

```markdown
## Review round <n>: <score>/10

Commit <short sha>, reviewed by a Claude subagent (<model>).

**Changed since round <n - 1>:** <each finding, and the commit that fixed it or the reason it was not fixed>

**CI:** <"Passes", each check that failed and why, or each one that passed only the second time>

**Playtest:** <what was played, the measured results, or why none was needed>

| Severity | Finding | Where |
|---|---|---|
| Must-fix | <what goes wrong for the player> | `src/file.ts:12` |

**Overridden by the owner:** <each finding, and what the owner said>

**Found, but not part of this change:** <each problem, its severity, and the pull request that fixes it or "follow-up to come">

**Result:** <"Passes" or "Another round is needed", and why>
```

Leave out the "Changed since" line in round 1, and the "Overridden" and "Found" lines if there is nothing to list.

## 5. Fix the findings and the failed checks, and repeat

If the round passed, go to step 6. List the nits that are left in your report. To fix them in this pull request, carry on here and review again.

1. Reproduce each finding before you change anything. For a failed check, find the cause in its log.
2. Fix every failed check, every must-fix finding, and every should-fix finding that the owner has not overridden. Each fix needs its own test, as described under Tests in step 1.
3. If a finding is wrong, leave the code alone and give the reason in the next brief and comment. The next reviewer decides. You cannot overrule a must-fix or should-fix finding yourself.
4. Commit all of it, and push once. CI and the next review both start from that commit.
5. Go back to step 3.

Ask the owner about a should-fix finding when the loop is stuck on it:

- It is still there after two attempts to fix it.
- Two reviews in a row did not accept your reason that it is wrong.
- The fix would change how the game is meant to play. Ask before you build it.
- It is one of the last findings after five rounds, and no must-fix finding or failed check is left.

Say what goes wrong for the player, how often, what you tried, and what you could still try. Ask whether to override the finding or how to go on, and leave the pull request as a draft until the answer. If the owner overrides it and the latest round now meets all four conditions, go to step 6 without another review. If not, fix what is left and go back to step 3.

If five rounds in a row do not pass, leave the pull request as a draft and go to step 7. Count the rounds from the comments on the pull request, so that running this command again does not start over.

## 6. Mark it ready

When a round passes, run `gh pr ready <number>`. Do not push anything after the passing review. If a later commit is needed, run `gh pr ready <number> --undo` and review again.

If other branches are stacked on this one, update them now:

1. Put their pull requests back to draft.
2. Merge this branch into the next one up, and push.
3. Review that pull request again from step 3, because its last review does not cover the new commit.

## 7. Follow up and report

Do this for every must-fix or should-fix problem that a review found outside the change:

1. Reproduce it. If you cannot, say so in the report and stop there.
2. Tell the owner what goes wrong for the player and how bad it is. Do not leave it only in a comment.
3. If the fix changes how the game is meant to play, ask the owner before you build it.
4. Find where the problem comes from.
   - If the owner has overridden it in another pull request, link the comment that records it, and leave the problem alone.
   - If an open pull request already fixes it, link that one.
   - If an open pull request causes it, put that pull request back to draft and add a comment there with the finding and its severity. It no longer passes. Fix it there from step 5, and give the finding to its next reviewer as an earlier finding.
   - Otherwise, fix it on its own branch from `master`, and take that pull request through this whole loop.
5. Comment on this pull request with a link to the one that fixes it.

List nits outside the change in the report, and leave them alone.

Remove the review worktrees with `git worktree remove <path>`. If that command refuses, leave the worktree and say so.

Report the link, the score of each round, the state of CI, what was fixed, what is still open, what the owner has overridden, and every follow-up pull request with its state.
