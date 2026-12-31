# Releasing the Windows app

Windows runs an unsigned `.exe` downloaded from the internet only after
SmartScreen's "Windows protected your PC" and a click on "More info", and it
names the publisher "Unknown". A signed one names its publisher, and
SmartScreen learns to trust it as it is downloaded. `make
desktop-windows-release` builds the app and signs it with
[`sign.sh`](sign.sh). The result is `bin/dist/Kubernetic-<version>-windows-amd64.exe`
and `-arm64.exe` (Windows on Arm), each signed by Harbur Cloud Solutions
S.L.U. and timestamped by Microsoft.

It signs with **Azure Artifact Signing** (formerly Trusted Signing). It is
Microsoft's own signing service, so no certificate file or USB token is
involved: the key stays in Azure. The certificate lasts three days and is
renewed daily. Every signature is timestamped, so it stays valid after the
certificate expires. Signing runs from your Mac with
[jsign](https://ebourg.github.io/jsign/), and
[osslsigncode](https://github.com/mtrojnar/osslsigncode) checks the result
as Windows would.

Set it up once, in this order.

## 1. The tools

```sh
brew install jsign osslsigncode azure-cli
az login          # with the Azure account that holds the subscription below
```

`make release` checks for these tools and for `az`'s sign-in before it tags
anything.

## 2. The Artifact Signing account

The account needs an Azure subscription that the company pays for. The Basic
SKU is enough: it is a monthly fee, with a quota of signatures far above a
release's one.

```sh
az provider register --namespace Microsoft.CodeSigning
az extension add --name artifact-signing
az group create --name harbur --location northeurope
az artifact-signing create -g harbur -n harbur -l northeurope --sku Basic
```

The account name must be unique across all of Azure and 3 to 24
alphanumeric characters. If `harbur` is taken, choose another name and change
`WINDOWS_SIGN_ACCOUNT` in the Makefile. Its region decides the endpoint.
North Europe's is `neu.codesigning.azure.net` (`WINDOWS_SIGN_ENDPOINT`); a
mismatch gives a 403. West Europe takes no new customers ("The selected region
is currently not accepting new customers"), hence North Europe.

Then give yourself the two roles the steps below need, on the account. Being
the subscription's Owner grants neither. The portal's member picker may find
nobody when you sign in with an account from another directory, so use `az`:

```sh
account=$(az artifact-signing show -g harbur -n harbur --query id -o tsv)
me=$(az ad signed-in-user show --query id -o tsv)
for role in "Artifact Signing Identity Verifier" "Artifact Signing Certificate Profile Signer"; do
  az role assignment create --role "$role" --assignee-object-id "$me" \
    --assignee-principal-type User --scope "$account"
done
```

The Identity Verifier may ask for validation (step 3). The Certificate
Profile Signer may sign: that role alone allows it, not Owner or Contributor.
Give it to whoever releases.

## 3. Identity validation (in the portal only)

The certificate names whoever Microsoft has validated, so validate the
company, not a person. Public Trust is open to organizations in the EU.

1. Go to the account in the [Azure portal](https://portal.azure.com), then
   Identity validations › **New identity** › **Public** (Private Trust is
   for code only your own machines trust). Enter the company's legal name
   exactly as the Registro Mercantil has it (Harbur Cloud Solutions S.L.U.),
   its website, its business identifier as **Tax ID** (the NIF,
   `B66473513`, no `ES`), its registered address, and a primary email on
   the website's domain.
2. Answer what Microsoft emails. The links expire after seven days.
   Documents must be less than 12 months old. Validation takes from one to
   30 business days.

The portal shows a "Certificate subject preview". Its `O=` value is the
publisher that Windows shows. If it differs from Harbur Cloud Solutions S.L.U.,
set `WINDOWS_SIGN_PUBLISHER` in the Makefile to it. `sign.sh` refuses a
signature that names any other organization.

## 4. The certificate profile

Once the validation is Completed, copy its ID from the portal and run:

```sh
az artifact-signing certificate-profile create -g harbur --account-name harbur \
  -n kubernetic --profile-type PublicTrust --identity-validation-id <validation ID>
```

## Release

`make release` builds the Windows app with the others and signs it (`make
desktop-dist`). To sign one build by itself:

```sh
make desktop-windows-release                  # on a commit tagged v5.0.0
make desktop-windows-release VERSION=v5.0.0   # anywhere else
```

`sign.sh` asks `az` for a token as it signs. The token reaches jsign through
its environment, never its arguments. In CI, set `AZURE_ACCESS_TOKEN`
instead. `sign.sh` then checks that the signature and its timestamp chain
to Microsoft's root, and that the certificate names the publisher. macOS
doesn't carry that root, so the repository has it
([`microsoft-identity-verification-root-2020.pem`](microsoft-identity-verification-root-2020.pem),
valid until 2045).

To release before validation is complete, set `SKIP_WINDOWS_SIGN=1 make
release`. That leaves the app unsigned, as it was before.

Check what a user's Windows will say, in PowerShell:

```powershell
Get-AuthenticodeSignature .\Kubernetic-5.0.0-windows-amd64.exe | Format-List
#  Status: Valid   SignerCertificate: CN=Harbur Cloud Solutions S.L.U., O=…
```

SmartScreen may still warn about the first releases. A new certificate
starts with no reputation, and Microsoft builds it from downloads; the
warning names the publisher meanwhile.
