#!/usr/bin/env bash
# Signs the Windows desktop app with Azure Artifact Signing (Authenticode,
# timestamped by Microsoft), so Windows names its publisher instead of
# "Unknown publisher", and SmartScreen builds a reputation for it.
# `make desktop-windows-release` runs it on the .exe `make desktop-windows`
# built. jsign signs from macOS or Linux; osslsigncode checks the result. See
# RELEASING.md for the Azure account and the tools.
#
#   sign.sh <exe>...
#
# Environment:
#   WINDOWS_SIGN_ENDPOINT   the account's regional endpoint host
#                           (neu.codesigning.azure.net)
#   WINDOWS_SIGN_ACCOUNT    the Artifact Signing account
#   WINDOWS_SIGN_PROFILE    its certificate profile (Public Trust)
#   WINDOWS_SIGN_PUBLISHER  the organization the certificate must name: the
#                           identity validation's legal name
#   AZURE_ACCESS_TOKEN      a token for https://codesigning.azure.net (CI);
#                           else `az` (signed in on your Mac) gets one
#   SKIP_WINDOWS_SIGN=1     leave it unsigned: Windows will say "Unknown publisher"
set -euo pipefail

(($#)) || { echo "usage: sign.sh <exe>..." >&2; exit 1; }

if [[ ${SKIP_WINDOWS_SIGN:-} == 1 ]]; then
  echo "Not signed (SKIP_WINDOWS_SIGN=1): Windows will say \"Unknown publisher\"."
  exit 0
fi

endpoint=${WINDOWS_SIGN_ENDPOINT:?set WINDOWS_SIGN_ENDPOINT to the endpoint host of the Artifact Signing account}
account=${WINDOWS_SIGN_ACCOUNT:?set WINDOWS_SIGN_ACCOUNT to the Artifact Signing account}
profile=${WINDOWS_SIGN_PROFILE:?set WINDOWS_SIGN_PROFILE to the certificate profile}
publisher=${WINDOWS_SIGN_PUBLISHER:?set WINDOWS_SIGN_PUBLISHER to the organization the certificate names}
root=$(cd "$(dirname "$0")" && pwd)/microsoft-identity-verification-root-2020.pem

for tool in jsign osslsigncode; do
  command -v "$tool" >/dev/null || { echo "sign.sh: no $tool: brew install jsign osslsigncode" >&2; exit 1; }
done

# The token reaches jsign through its environment (env:), never its arguments,
# which any process may list. It lasts an hour or so: one is asked for here,
# when signing, not when the release started.
if [[ -z ${AZURE_ACCESS_TOKEN:-} ]]; then
  command -v az >/dev/null || { echo "sign.sh: no az: brew install azure-cli, then az login" >&2; exit 1; }
  AZURE_ACCESS_TOKEN=$(az account get-access-token --resource https://codesigning.azure.net --query accessToken --output tsv) ||
    { echo "sign.sh: az has no token for Artifact Signing: az login" >&2; exit 1; }
fi
export AZURE_ACCESS_TOKEN

for exe in "$@"; do
  echo "Signing $exe"
  # The certificate lasts three days, so the signature is timestamped (by
  # Microsoft's authority, RFC 3161) to stay valid after it. --replace: signed
  # again, it holds one signature, not one nested in another.
  jsign --storetype TRUSTEDSIGNING --keystore "$endpoint" --storepass env:AZURE_ACCESS_TOKEN \
    --alias "$account/$profile" --alg SHA-256 --name Kubernetic --replace \
    --tsaurl http://timestamp.acs.microsoft.com/ --tsmode RFC3161 "$exe"

  # Checked as Windows would: the signature and its timestamp chain to
  # Microsoft's root (which macOS doesn't carry, hence the file), and the
  # certificate is the publisher's.
  out=$(osslsigncode verify -in "$exe" -CAfile "$root" -TSA-CAfile "$root" 2>&1) ||
    { echo "$out" >&2; echo "sign.sh: $exe: the signature doesn't verify" >&2; exit 1; }
  subject=$(awk '/Signer [#]0:/ { s = 1 } s && /Subject:/ { sub(/^[^:]*: */, ""); print; exit }' <<<"$out")
  [[ ,$subject, == *",O=$publisher,"* ]] ||
    { echo "sign.sh: $exe is signed by '$subject', not $publisher" >&2; exit 1; }
  echo "Signed $exe: $subject"
done
