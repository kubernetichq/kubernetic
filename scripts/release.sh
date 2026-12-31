#!/usr/bin/env bash
# Releases a version, start to end, from a Mac: `make release`, which asks
# which version (a revision, minor or major bump of the latest), or
# `make release VERSION=vX.Y.Z`.
#
#   1. moves what CHANGELOG.md has under Unreleased under the version, in a
#      commit on main ("Release vX.Y.Z", pushed: an admin's push skips the
#      checks main asks for), unless the version has its section already;
#   2. tags that commit with the version and pushes the tag, which has CI
#      test it, build the image and make the GitHub Release with the CLI
#      binaries, its notes the version's section of CHANGELOG.md;
#   3. meanwhile builds every desktop app here (`make desktop-dist`): the
#      macOS app signed and notarized (desktop/darwin/RELEASING.md), Windows'
#      signed (desktop/windows/RELEASING.md), and Linux' (in Docker), and
#      latest.json, which every install reads to learn of a newer version;
#   4. waits for CI's release job, which makes the GitHub Release;
#   5. attaches the apps to it, then latest.json once each app it names is
#      the Release's, and only then makes it GitHub's latest, which the
#      website's downloads follow (`make desktop-publish`).
#
# Run it again after a failure: a tag already on HEAD is offered first and
# kept, as is a version's section in CHANGELOG.md, the apps are built again,
# and what the Release has already is kept.
set -euo pipefail

die() { echo "release: $*" >&2; exit 1; }

# changelog <command> [<arg>]: CHANGELOG.md's tool (backend/changelog/cmd).
changelog() { (cd backend && go run ./changelog/cmd "$@"); }

# choose <prompt> <option>...: a menu on the terminal, picked with the arrows
# (or j/k, or an option's number) and Enter. Prints the picked option's index.
# Plain bash, 3.2 too (macOS'): no fractional read timeouts.
choose() {
  local prompt=$1 i=0 n key rest j
  shift
  local options=("$@")
  n=${#options[@]}
  [[ -t 0 && -t 2 ]] || die "no terminal to ask on: run make release VERSION=vX.Y.Z"
  printf '%s \033[2m(↑/↓, Enter)\033[0m\n' "$prompt" >&2
  printf '\033[?25l' >&2 # the cursor, hidden while the menu is up
  trap 'printf "\033[?25h" >&2' EXIT
  while :; do
    for j in "${!options[@]}"; do
      if ((j == i)); then
        printf '\033[2K\033[36m❯ %s\033[0m\n' "${options[j]}" >&2
      else
        printf '\033[2K  %s\n' "${options[j]}" >&2
      fi
    done
    IFS= read -rsn1 key
    case $key in
      $'\e')
        IFS= read -rsn2 rest
        case $rest in
          '[A') i=$(((i + n - 1) % n)) ;;
          '[B') i=$(((i + 1) % n)) ;;
        esac
        ;;
      k) i=$(((i + n - 1) % n)) ;;
      j) i=$(((i + 1) % n)) ;;
      [1-9]) ((key <= n)) && i=$((key - 1)) ;;
      '') break ;;
    esac
    printf '\033[%dA' "$n" >&2
  done
  printf '\033[?25h' >&2
  trap - EXIT
  echo "$i"
}

# The latest release: the highest vX.Y.Z tag.
latest_tag() {
  git tag --list 'v*' --sort=-v:refname | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | head -n 1 || true
}

# pick_version: the version to release, asked. A release tag on HEAD already
# (a release that stopped half way) comes first, to go on with it.
pick_version() {
  local latest major minor patch on_head since labels versions picked
  latest=$(latest_tag)
  latest=${latest:-v0.0.0}
  IFS=. read -r major minor patch <<<"${latest#v}"
  on_head=$(git tag --points-at HEAD --list 'v*' | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | tail -n 1 || true)
  labels=() versions=()
  if [[ -n $on_head ]]; then
    labels+=("continue  $on_head  (it tags HEAD already)")
    versions+=("$on_head")
  fi
  labels+=("revision  v$major.$minor.$((patch + 1))" "minor     v$major.$((minor + 1)).0" "major     v$((major + 1)).0.0" "cancel")
  versions+=("v$major.$minor.$((patch + 1))" "v$major.$((minor + 1)).0" "v$((major + 1)).0.0" "")
  since=$(git rev-list --count "$latest..HEAD" 2>/dev/null || echo "?")
  picked=$(choose "Latest release is $latest, $since commits ago. Release which version?" "${labels[@]}")
  [[ -n ${versions[picked]} ]] || die "cancelled"
  echo "${versions[picked]}"
}

main() {
  local version=${1:-}
  cd "$(git rev-parse --show-toplevel)"

  # What every step needs, checked before anything is asked or tagged.
  [[ $(uname) == Darwin ]] || die "release from a Mac: the macOS app is signed with its keychain's certificate"
  command -v gh >/dev/null && gh auth status >/dev/null 2>&1 || die "gh isn't signed in: gh auth login"
  docker info >/dev/null 2>&1 || die "Docker isn't running: the Linux apps build in it"
  if [[ ${SKIP_WINDOWS_SIGN:-} != 1 ]]; then
    command -v jsign >/dev/null && command -v osslsigncode >/dev/null ||
      die "the Windows app is signed with jsign and checked with osslsigncode: brew install jsign osslsigncode"
    az account get-access-token --resource https://codesigning.azure.net --output none >/dev/null 2>&1 ||
      die "az has no token to sign the Windows app: az login (desktop/windows/RELEASING.md), or SKIP_WINDOWS_SIGN=1"
  fi
  [[ $(git branch --show-current) == main ]] || die "not on main: releases are tagged on main"
  [[ -z $(git status --porcelain) ]] || die "the tree has changes: commit or drop them"
  git fetch --quiet origin main --tags
  commit=$(git rev-parse HEAD)
  [[ $commit == "$(git rev-parse origin/main)" ]] || die "main isn't origin/main: pull or push first"

  changelog check
  # What goes out, before the version is asked: it says which bump it is.
  if notes=$(changelog notes Unreleased 2>/dev/null); then
    printf '\033[1mUnreleased in CHANGELOG.md:\033[0m\n\n%s\n\n' "$notes" >&2
  fi
  [[ -n $version ]] || version=$(pick_version)
  [[ $version =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "VERSION is '$version', not vX.Y.Z"
  echo "release: releasing $version"

  # 1 and 2. CHANGELOG.md's section for the version, then the tag: each made
  # unless it is there already, the tag on this commit.
  if git rev-parse --quiet --verify "refs/tags/$version" >/dev/null; then
    [[ $(git rev-parse "$version^{commit}") == "$commit" ]] || die "$version tags another commit than HEAD"
    changelog has "$version" >/dev/null 2>&1 ||
      die "$version tags HEAD, but CHANGELOG.md there has no section for it: CI's Release takes its notes from there"
    echo "release: $version tags HEAD already: going on"
  else
    if changelog has "$version" >/dev/null 2>&1; then
      echo "release: CHANGELOG.md has $version's section already"
    else
      changelog release "$version"
      git commit --quiet --message "Release $version" \
        --message "Moves what CHANGELOG.md had under Unreleased under $version." CHANGELOG.md
      if ! git push --quiet origin HEAD:main; then
        git reset --quiet --keep "$commit"
        die "main didn't take the commit that moves Unreleased under $version (pushing to it skips its checks: an admin's to do). Move it in a pull request (cd backend && go run ./changelog/cmd release $version), then release again"
      fi
      commit=$(git rev-parse HEAD)
      echo "release: moved CHANGELOG.md's Unreleased under $version, on main"
    fi
    git tag --annotate "$version" --message "$version"
    echo "release: tagged $version"
  fi
  git push --quiet origin "refs/tags/$version"

  # 3. The apps, while CI runs. VERSION is the tag's: git describe would say so
  # too, but say it outright.
  make desktop-dist VERSION="$version"

  # 4. CI's run for the tag (it shows up a few seconds after the push), then its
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

  # 5. The apps on the Release.
  make desktop-publish VERSION="$version"

  failed=$(gh run view "$run" --json jobs --jq '[.jobs[] | select(.conclusion == "failure") | .name] | join(", ")')
  [[ -z $failed ]] || echo "release: note: CI's $failed failed: see $url" >&2
  echo "release: $version is out: $(gh release view "$version" --json url --jq .url)"
}

# Sourced (to try the menu), it only defines the functions.
if [[ ${BASH_SOURCE[0]} == "$0" ]]; then
  main "$@"
fi
