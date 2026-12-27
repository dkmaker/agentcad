#!/usr/bin/env bash
# Publishes the version in package.json: a commit on the release branch, which the
# Addon Manager installs and updates from, and a GitHub release with a zip.
set -euo pipefail
cd "$(dirname "$0")/.."

version=$(node -p 'require("./package.json").version')
tag="v$version"

[[ $(git branch --show-current) == main ]] || { echo "Release from main." >&2; exit 1; }
[[ -z $(git status --porcelain) ]] || { echo "Commit your changes first." >&2; exit 1; }
git fetch origin --tags
if git rev-parse -q --verify "refs/tags/$tag" >/dev/null; then
  echo "$tag exists. Raise the version in package.json first (npm version --no-git-tag-version patch)." >&2
  exit 1
fi

npm ci
npm run build
npm test
node scripts/package.mjs
(cd dist && rm -f "agentcad-$version.zip" && zip -qr "agentcad-$version.zip" agentcad)

git push origin main
source=$(git rev-parse --short HEAD)

# The branch must only move forward: installed copies are updated with git pull.
worktree=$(mktemp -d)
trap 'git worktree remove --force "$worktree"' EXIT
if git rev-parse -q --verify refs/remotes/origin/release >/dev/null; then
  git worktree add -q --detach "$worktree" origin/release
else
  git worktree add -q --detach "$worktree"
  git -C "$worktree" checkout -q --orphan release-new
fi
git -C "$worktree" rm -rqf --ignore-unmatch .
cp -a dist/agentcad/. "$worktree"/
git -C "$worktree" add -A
git -C "$worktree" commit -qm "release: $tag (built from $source)"
git -C "$worktree" push origin HEAD:refs/heads/release

gh release create "$tag" "dist/agentcad-$version.zip" --target main --title "AgentCAD $version" --generate-notes
