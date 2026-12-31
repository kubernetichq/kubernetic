# Releasing the macOS app

A Mac opens an app downloaded from the internet only if it is **signed** with
a Developer ID certificate and **notarized** (scanned by Apple, which then
vouches for it). Without both, Gatekeeper says the app "is damaged" or "can't
be opened". `make desktop-release` does both, with
[`release.sh`](release.sh), and leaves
`bin/dist/Kubernetic-<version>.dmg`: a universal (Apple silicon and
Intel) app, its notarization ticket stapled in so it opens offline too.

It needs two credentials, made once.

## 1. Apple Developer Program

This app replaces Kubernetic.app 4.x in place (same bundle ID,
`com.kubernetic.desktop`), which was signed by Apple team **`W97SF6G9ZU`**.
Sign with that same team: macOS ties what the old app kept to it, and the
old app's updater (Electron's Squirrel.Mac) installs an update only if its
signature is that team's and that bundle ID.

So use that team's membership (99 USD a year: check it is still active at
<https://developer.apple.com/account>, Membership details). Only its
**Account Holder** can create the certificate below.

## 2. The Developer ID Application certificate (signs)

On your Mac, with Xcode signed in to the team (Xcode › Settings › Accounts):

1. Xcode › Settings › Accounts › the team › **Manage Certificates…**
2. **+** › **Developer ID Application**.

Xcode makes the private key in your login keychain and the certificate with
it. Check:

```sh
security find-identity -v -p codesigning
#  1) 3F2A… "Developer ID Application: <the team's name> (W97SF6G9ZU)"
```

That quoted name is `MACOS_SIGN_IDENTITY`.
Apple allows a handful of Developer ID certificates per team, each valid for
5 years; what was signed while it was valid stays valid after.

## 3. An App Store Connect API key (notarizes)

[App Store Connect](https://appstoreconnect.apple.com) › Users and Access ›
Integrations › App Store Connect API › **Team Keys** › **+**: name it
`kubernetic-portal notary`, access **Developer**. Download the `.p8`: Apple
offers it **once**. Note its **Key ID** and the **Issuer ID** above the list.

Store it for `notarytool` in your keychain:

```sh
xcrun notarytool store-credentials kubernetic \
  --key ~/Downloads/AuthKey_ABCD123456.p8 --key-id ABCD123456 \
  --issuer 01234567-89ab-cdef-0123-456789abcdef
```

## Release from your Mac

```sh
make desktop-release                  # on a commit tagged v5.0.0
make desktop-release VERSION=v5.0.0   # anywhere else
```

The Makefile names the certificate and the `kubernetic` notary profile, so
neither needs setting; `MACOS_SIGN_IDENTITY` and `NOTARY_PROFILE` override
them. It refuses a `VERSION` that isn't `vX.Y.Z`, which an untagged or edited
tree gets from `git describe`, unless `SKIP_NOTARIZE=1`.

Notarization usually takes a few minutes. If Apple rejects it, the script
prints Apple's log of why. To try the signature alone first: `SKIP_NOTARIZE=1`.

Check what a user's Mac will say:

```sh
spctl --assess --type open --context context:primary-signature -vv bin/dist/Kubernetic-5.0.0.dmg
#  accepted  source=Notarized Developer ID
```

## How installed apps update

The app installs an update itself (`backend/internal/adapters/selfupdate`): it
downloads the `.dmg` `latest.json` names, checks its SHA-256, copies the app in
it beside the running one, checks that the copy is signed with our Developer ID
(this bundle ID and team), is the version announced and runs on this macOS,
swaps the two and reopens. So **never change the bundle ID or the team**: every
installed app would refuse the update. To try a released image against it:

```sh
cd backend && KUBERNETIC_TEST_DMG=/path/to/Kubernetic-5.1.0.dmg \
  KUBERNETIC_TEST_DMG_VERSION=5.1.0 go test ./internal/adapters/selfupdate
```

Kubernetic 4.x's own updater installs this app too, then opens it by
`Contents/Frameworks/Squirrel.framework/Resources/ShipIt`, which `make desktop`
links to the app's binary: it answers to that name by opening the app. 4.x may
ask for an administrator's password and install as root: the app is then given
to the user first, so that it can update itself from there on.

## Publish it

CI doesn't build the desktop apps: they are released from your Mac, which
holds the certificate. On main, up to date with origin:

```sh
make release                  # asks: revision, minor or major bump of the latest tag
make release VERSION=v5.1.0   # or says it
```

It tags HEAD and pushes the tag, which has CI make the GitHub Release with the
CLI binaries. Meanwhile it builds every desktop app into `bin/dist`
(`make desktop-dist`: this `.dmg`, the Windows `.exe`s, signed as
[`../windows/RELEASING.md`](../windows/RELEASING.md) says, the Linux amd64
and arm64 binaries in Docker, their checksums, and `latest.json`), waits for
CI's release job, and attaches them (`make desktop-publish`). It needs Docker
running, and `gh` and `az` signed in. After a failure, run it again: a tag
already on HEAD is kept, and so is what the Release already has; to replace an
app, delete it from the Release first.

`latest.json` is what every install reads, through
<https://www.kubernetic.com/desktop/latest.json>, to learn of a newer version:
the version, its notes, and each app's URL, SHA-256 and minimum OS
(`backend/latest`). It is attached last, and only once each app it names is on
the Release as built in this run. A rerun builds the apps again, signed anew,
so one kept from an earlier run doesn't match: `desktop-publish` says which,
and attaches `latest.json` once those are deleted from the Release and it runs
again.

CI makes the Release without marking it GitHub's latest; `desktop-publish` does,
as its last step. Until then `releases/latest`, the website's downloads and
every install's check stay on the version before, however long the apps take.
