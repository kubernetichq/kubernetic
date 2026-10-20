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

That quoted name is `MACOS_SIGN_IDENTITY`. The key exists only in this
keychain: back it up (step 4), since a lost key means a new certificate.
Apple allows a handful of Developer ID certificates per team, each valid for
5 years; what was signed while it was valid stays valid after.

## 3. An App Store Connect API key (notarizes)

[App Store Connect](https://appstoreconnect.apple.com) › Users and Access ›
Integrations › App Store Connect API › **Team Keys** › **+**: name it
`kubernetic-portal notary`, access **Developer**. Download the `.p8`: Apple
offers it **once**. Note its **Key ID** and the **Issuer ID** above the list.

Store it for `notarytool` in your keychain:

```sh
xcrun notarytool store-credentials kubernetic-portal \
  --key ~/Downloads/AuthKey_ABCD123456.p8 --key-id ABCD123456 \
  --issuer 01234567-89ab-cdef-0123-456789abcdef
```

## Release from your Mac

```sh
MACOS_SIGN_IDENTITY="Developer ID Application: <the team's name> (W97SF6G9ZU)" \
NOTARY_PROFILE=kubernetic-portal \
make desktop-release VERSION=v5.0.0
```

Notarization usually takes a few minutes. If Apple rejects it, the script
prints Apple's log of why. To try the signature alone first: `SKIP_NOTARIZE=1`.

Check what a user's Mac will say:

```sh
spctl --assess --type open --context context:primary-signature -vv bin/dist/Kubernetic-5.0.0.dmg
#  accepted  source=Notarized Developer ID
```

## 4. For CI

The release job runs on a macOS runner and needs the same two credentials
as GitHub Actions secrets (repository › Settings › Secrets and variables ›
Actions), never committed:

| Secret | What |
| --- | --- |
| `MACOS_CERTIFICATE_P12` | the certificate and its key, exported as `.p12`, base64 |
| `MACOS_CERTIFICATE_PASSWORD` | the `.p12`'s password |
| `MACOS_SIGN_IDENTITY` | the quoted name from step 2 |
| `NOTARY_KEY_P8` | the `.p8` from step 3, base64 |
| `NOTARY_KEY_ID`, `NOTARY_ISSUER` | its Key ID and the Issuer ID |

Export the `.p12` from Keychain Access: login keychain › My Certificates ›
right-click "Developer ID Application: …" (expand it: the key must be under
it) › **Export…** › `.p12`, with a strong password. Then:

```sh
base64 -i DeveloperID.p12 | pbcopy        # paste as MACOS_CERTIFICATE_P12
base64 -i AuthKey_ABCD123456.p8 | pbcopy  # paste as NOTARY_KEY_P8
```

Keep the `.p12` and `.p8` in the team's password manager, the backup of
step 2, and delete them from Downloads.
