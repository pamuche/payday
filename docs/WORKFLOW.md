# Working on PayDay with Claude Code

How to build PayDay step by step with Claude Code in VS Code. The plan is in [PLAN.md](PLAN.md); the rules for coding agents are in [../CLAUDE.md](../CLAUDE.md).

## Once, before you start

1. **Create the GitHub repository** (public, no README, so it stays empty) and link your local folder:
   ```bash
   cd ~/Dev/b63/PayDay
   git init && git add . && git commit -m "Plan and agent rules"
   git branch -M main
   git remote add origin git@github.com:<you>/payday.git
   git push -u origin main
   ```
2. **Install the tools:** Docker, Node or Bun, and git. M0 lists anything that is still missing.
3. **Read PLAN.md and CLAUDE.md once.** Change anything you disagree with now, because coding agents follow these files.

## For each milestone (M0, M1, M2 …)

**Step 1: start a new session and a branch.** Open a new Claude Code conversation in VS Code and write:
> Start M1 from docs/PLAN.md. Create a branch `m1-ledger`. First list the tasks and the tests you plan, then wait for my OK.

**Step 2: check the plan and the tests.** This is your most important job. Do the test cases match how bookkeeping should work? Correct them before any code is written.

**Step 3: let it build.** Say "OK, implement it". The agent writes tests and code in small steps and runs the tests. You approve file changes in the diff view. For the bookkeeping core (`packages/core`), read the changes; for the UI, a quick look is enough.

**Step 4: check the result yourself.**
- Run `docker compose -f compose.dev.yml up` and click through the app with the demo company.
- Or ask "show me how to test this", or use `/run`.

**Step 5: review and merge.**
- Run `/code-review` and let the agent fix what it finds.
- Ask it to "commit and push, and open a pull request". The automatic tests on GitHub must pass.
- Merge the pull request into `main` on GitHub yourself.

**Step 6: close the session.** Start the next milestone in a fresh session. Everything important is in the plan, CLAUDE.md and git, so nothing gets lost.

## Inside a milestone: work in small pieces

Don't ask for a whole milestone in one go. Ask for one feature at a time:
> Implement D7 duplicate detection with the tests from the plan.

Then: tests green → commit → next feature. If something goes wrong, you only lose a small step.

## VS Code panel or terminal

- **Claude Code panel in VS Code (default):** diffs to accept or reject, clickable file links, and your editor selection is passed to the agent.
- **Terminal (`claude`):** for long runs on their own, or several sessions in parallel, each in its own git worktree.
- Both use the same Claude Max subscription and the same CLAUDE.md.
- Don't let a second AI agent (e.g. Copilot agent mode) edit the same files. Plain autocompletion is fine.

## Rules for you

- **Never put real bank data, PINs or passwords in the chat or the repository.** Only the fixtures are used until M10.
- **If a test of expected values fails,** the agent must not change the expected value. You decide whether the code or the expected value is wrong. Ask the Steuerberater if unsure.
- **If the agent gets stuck or goes in circles,** stop it (Esc), describe the problem in one sentence, or start a new session.
- **If you change your mind about how something should work,** have the plan updated first ("update PLAN.md: …"), then the code.
- **Every few days, check your usage** in the Claude settings, to stay within your Max plan.

## Rhythm

- **Per day:** 1–3 features, each one tested and committed.
- **Per milestone:** 1–3 weeks, ending with a review, merge, and a short look at the app.
- **After the MVP:** use PayDay in parallel with your normal bookkeeping (or the Steuerberater's) for a while, compare the results monthly, then start M10 (FinTS) with your real accounts.
