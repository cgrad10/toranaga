---
name: pr
description: Create a pull request for this project. Runs tests, validates types, then opens a PR with a structured summary.
argument-hint: "[optional PR title]"
allowed-tools: Bash(git *), Bash(gh *), Bash(npm *)
---

# Create Pull Request

## Steps

1. **Confirm working state**
   - Run `git status` and `git diff` to understand all staged and unstaged changes
   - Run `git log --oneline main..HEAD` to see commits on this branch
   - If on `main` with no branch, stop and ask the user to create a feature branch first

2. **Run the CI gate**
   - Run `npm run test:ci` from the repo root
   - If it fails, report the failure and stop — do not create the PR until tests pass

3. **Push the branch**
   - If the branch has no upstream, push with `git push -u origin HEAD`
   - Otherwise push normally with `git push`

4. **Draft the PR**

   Title (use `$ARGUMENTS` if provided, otherwise infer from commits):
   - Keep under 70 characters
   - Use imperative mood ("Add X", "Fix Y", "Refactor Z")
   - No ticket numbers unless the user provided one

   Body template:
   ```
   ## Summary
   - <bullet 1>
   - <bullet 2>

   ## Changes
   - <service or package changed>: <what changed>

   ## Test plan
   - [ ] `npm run test:ci` passes
   - [ ] Manually verified: <describe what was checked>

   🤖 Generated with [Claude Code](https://claude.com/claude-code)
   ```

5. **Create the PR**
   ```bash
   gh pr create --title "<title>" --body "$(cat <<'EOF'
   <body>
   EOF
   )"
   ```

6. Return the PR URL to the user.

## Notes

- Services are Python (`services/api`, `services/ingest`) — changes there require `npm run test:api` or `npm run test:ingest` to pass
- TypeScript packages (`packages/domain`, `packages/ui`, `packages/api-client`) require `npm run typecheck`
- `npm run test:ci` covers both typecheck and all unit tests
- Do not force-push to `main`
- Do not skip hooks (`--no-verify`)
