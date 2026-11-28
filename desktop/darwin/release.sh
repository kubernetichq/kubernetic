#!/usr/bin/env bash
# Signs the desktop app, packs it in a disk image, and has Apple notarize it,
# so Gatekeeper opens it on any Mac, offline too. `make desktop-release` runs
# it on the app `make desktop` built. See RELEASING.md for the credentials.
#
#   release.sh <app> <dmg>
#
# Environment:
#   MACOS_SIGN_IDENTITY  the Developer ID Application certificate, as
#                        `security find-identity -v -p codesigning` names it
#   NOTARY_PROFILE       a notarytool keychain profile (on your Mac), or
#   NOTARY_KEY, NOTARY_KEY_ID, NOTARY_ISSUER
#                        an App Store Connect API key: the .p8 file, its ID
#                        and the issuer ID (in CI)
#   SKIP_NOTARIZE=1      sign and pack only, to try the signature
set -euo pipefail

app=${1:?usage: release.sh <app> <dmg>}
dmg=${2:?usage: release.sh <app> <dmg>}
identity=${MACOS_SIGN_IDENTITY:?set MACOS_SIGN_IDENTITY to the Developer ID Application certificate (security find-identity -v -p codesigning)}

notary=()
if [[ ${SKIP_NOTARIZE:-} != 1 ]]; then
  if [[ -n ${NOTARY_PROFILE:-} ]]; then
    notary=(--keychain-profile "$NOTARY_PROFILE")
  elif [[ -n ${NOTARY_KEY:-} ]]; then
    notary=(--key "$NOTARY_KEY" --key-id "${NOTARY_KEY_ID:?set NOTARY_KEY_ID}" --issuer "${NOTARY_ISSUER:?set NOTARY_ISSUER}")
  else
    echo "release.sh: set NOTARY_PROFILE, or NOTARY_KEY, NOTARY_KEY_ID and NOTARY_ISSUER (or SKIP_NOTARIZE=1)" >&2
    exit 1
  fi
fi

# Hardened runtime (--options runtime), which notarization requires, and a
# secure timestamp, so the signature outlives the certificate. The app is one
# binary: nothing nested to sign first. It needs no entitlements: not
# sandboxed, and WebKit's JIT runs in WebKit's own processes.
echo "Signing $app"
codesign --force --options runtime --timestamp --sign "$identity" "$app"
codesign --verify --strict --verbose=2 "$app"

echo "Packing $dmg"
mkdir -p "$(dirname "$dmg")"
work=$(mktemp -d)
mounted=
# Detach only an image this script attached: detaching a path that is no
# longer a mount point would act on the disk that holds it.
trap '[[ -n $mounted ]] && hdiutil detach -quiet "$mounted"; rm -rf "$work"' EXIT
mkdir "$work/stage"
cp -R "$app" "$work/stage/"
ln -s /Applications "$work/stage/Applications"
# The mounted volume shows the app's icon, not macOS's blank disk: the icon
# at the volume's root, and the root's custom-icon Finder flag, which only a
# mounted image takes. So the image is made writable, mounted out of sight
# (never on /Volumes, where another Kubernetic may be), flagged, then compressed.
cp "$app/Contents/Resources/Kubernetic.icns" "$work/stage/.VolumeIcon.icns"
hdiutil create -quiet -volname "Kubernetic" -srcfolder "$work/stage" -fs HFS+ -format UDRW "$work/rw.dmg"
dev=$(hdiutil attach -nobrowse -noautoopen -mountpoint "$work/mnt" "$work/rw.dmg" | awk '/^\/dev\// && !d { d = $1 } END { print d }')
mounted=$dev
xattr -wx com.apple.FinderInfo 0000000000000000040000000000000000000000000000000000000000000000 "$work/mnt"
hdiutil detach -quiet "$dev"
mounted=
rm -f "$dmg"
hdiutil convert -quiet "$work/rw.dmg" -format UDZO -o "$dmg"
codesign --force --timestamp --sign "$identity" "$dmg"

if [[ ${SKIP_NOTARIZE:-} == 1 ]]; then
  echo "Signed, not notarized: Gatekeeper will refuse it on another Mac."
  exit 0
fi

# Notarizing the disk image covers the app in it. Apple answers in minutes,
# sometimes longer.
echo "Notarizing $dmg"
result=$(xcrun notarytool submit "$dmg" "${notary[@]}" --wait --output-format json)
id=$(plutil -extract id raw - <<<"$result")
status=$(plutil -extract status raw - <<<"$result")
if [[ $status != Accepted ]]; then
  echo "Notarization $id: $status" >&2
  xcrun notarytool log "$id" "${notary[@]}" >&2 || true
  exit 1
fi

# The ticket goes in the image too, so Gatekeeper needn't ask Apple.
xcrun stapler staple "$dmg"
xcrun stapler validate "$dmg"
spctl --assess --type open --context context:primary-signature --verbose=2 "$dmg"
echo "Released $dmg"
