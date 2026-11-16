#!/usr/bin/env bash
# Releases a version, start to end, from a Mac: `make release VERSION=vX.Y.Z`.
#
#   1. tags HEAD of main with VERSION and pushes the tag, which has CI test it,
#      build the image and make the GitHub Release with the CLI binaries;
#   2. meanwhile builds every desktop app here (`make desktop-dist`): the
#      macOS app signed and notarized (desktop/darwin/RELEASING.md), Windows',
#      and Linux' (in Docker);
#   3. waits for CI's release job, which makes the GitHub Release;
#   4. attaches the apps to it (`make desktop-publish`).
#
# Run it again after a failure: a tag already on HEAD is kept, the apps are
# built again, and what the Release has already is kept.
set -euo pipefail

die() { echo "release: $*" >&2; exit 1; }

version=${1:-}
[[ $version =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "VERSION is '${version}': run make release VERSION=vX.Y.Z"

cd "$(git rev-parse --show-toplevel)"

# What every step needs, checked before anything is tagged.
[[ $(uname) == Darwin ]] || die "release from a Mac: the macOS app is signed with its keychain's certificate"
command -v gh >/dev/null && gh auth status >/dev/null 2>&1 || die "gh isn't signed in: gh auth login"
docker info >/dev/null 2>&1 || die "Docker isn't running: the Linux apps build in it"
[[ $(git branch --show-current) == main ]] || die "not on main: releases are tagged on main"
[[ -z $(git status --porcelain) ]] || die "the tree has changes: commit or drop them"
git fetch --quiet origin main --tags
commit=$(git rev-parse HEAD)
[[ $commit == "$(git rev-parse origin/main)" ]] || die "main isn't origin/main: pull or push first"

# 1. The tag: made unless it is there already, on this commit.
if git rev-parse --quiet --verify "refs/tags/$version" >/dev/null; then
  [[ $(git rev-parse "$version^{commit}") == "$commit" ]] || die "$version tags another commit than HEAD"
  echo "release: $version tags HEAD already: going on"
else
  git tag --annotate "$version" --message "$version"
  echo "release: tagged $version"
fi
git push --quiet origin "refs/tags/$version"

# 2. The apps, while CI runs. VERSION is the tag's: git describe would say so
# too, but say it outright.
make desktop-dist VERSION="$version"

# 3. CI's run for the tag (it shows up a few seconds after the push), then its
# release job. Only that job matters to the apps; another one failing (the
# image) is said, not waited on.
echo "release: waiting for CI on $version"
run=
for _ in $(seq 60); do
  run=$(gh run list --workflow ci.yml --event push --branch "$version" --commit "$commit" \
    --json databaseId --jq '.[0].databaseId // empty')
  [[ -n $run ]] && break
  sleep 10
done
[[ -n $run ]] || die "no CI run for $version after 10 minutes: see gh run list --workflow ci.yml"
url=$(gh run view "$run" --json url --jq .url)
echo "release: CI is $url"

while :; do
  state=$(gh run view "$run" --json status,jobs \
    --jq '[.status, ((.jobs[] | select(.name == "release") | .conclusion) // "")] | join(" ")')
  read -r status conclusion <<<"$state"
  [[ $conclusion == success ]] && break
  if [[ -n $conclusion ]] || [[ $status == completed ]]; then
    die "CI's release job is '${conclusion:-not run}': the Release isn't made. See $url (gh run view $run --log-failed), then make release VERSION=$version again"
  fi
  sleep 30
done
gh release view "$version" >/dev/null || die "CI's release job passed, but there is no Release $version"

# 4. The apps on the Release.
make desktop-publish VERSION="$version"

failed=$(gh run view "$run" --json jobs --jq '[.jobs[] | select(.conclusion == "failure") | .name] | join(", ")')
[[ -z $failed ]] || echo "release: note: CI's $failed failed: see $url" >&2
echo "release: $version is out: $(gh release view "$version" --json url --jq .url)"
