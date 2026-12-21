package selfupdate

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// publisher is whom an update must be signed by: the organization Microsoft
// validated for our certificate, as desktop/windows/sign.sh checks it.
// Written here rather than read from the running app, so a build signed
// otherwise never lowers it. The certificate itself changes every three days.
const publisher = "Harbur Cloud Solutions S.L.U."

var managed = map[string]string{
	"/scoop/apps/":               "Scoop",
	"/chocolatey/":               "Chocolatey",
	"/microsoft/winget/":         "WinGet",
	"/program files/winget/":     "WinGet",
	"/program files/windowsapps": "the Microsoft Store",
}

// manager is who installed exe, "" when the user put it there.
func manager(exe string) string { return managerOf(exe, managed) }

var (
	wintrust = windows.NewLazySystemDLL("wintrust.dll")
	// What WinVerifyTrust found, not in x/sys: the signer it checked, so
	// never a certificate the file merely carries.
	provDataFromState  = wintrust.NewProc("WTHelperProvDataFromStateData")
	provSignerFromData = wintrust.NewProc("WTHelperGetProvSignerFromChain")
	provCertFromSigner = wintrust.NewProc("WTHelperGetProvCertFromChain")
)

// providerCert starts as wintrust.h's CRYPT_PROVIDER_CERT.
type providerCert struct {
	size uint32
	cert *windows.CertContext
}

// verifySignature refuses a file without a good Authenticode signature of
// our publisher's.
func verifySignature(path string) error {
	by, err := signer(path, windows.WTD_REVOKE_WHOLECHAIN)
	// Whether the certificate was revoked can't always be asked (a proxy that
	// lets only some sites through): the rest is checked all the same.
	if errors.Is(err, windows.Errno(windows.CERT_E_REVOCATION_FAILURE)) || errors.Is(err, windows.Errno(windows.CRYPT_E_REVOCATION_OFFLINE)) {
		by, err = signer(path, windows.WTD_REVOKE_NONE)
	}
	if err != nil {
		return fmt.Errorf("the update isn't signed by Kubernetic's developer: %w", err)
	}
	if by != publisher {
		return fmt.Errorf("the update is signed by %q, not by Kubernetic's developer", by)
	}
	return nil
}

// signer is the organization that signed path, once Windows trusts the
// signature.
func signer(path string, revocation uint32) (string, error) {
	name, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return "", err
	}
	file := &windows.WinTrustFileInfo{Size: uint32(unsafe.Sizeof(windows.WinTrustFileInfo{})), FilePath: name}
	data := &windows.WinTrustData{
		Size:                            uint32(unsafe.Sizeof(windows.WinTrustData{})),
		UIChoice:                        windows.WTD_UI_NONE,
		RevocationChecks:                revocation,
		UnionChoice:                     windows.WTD_CHOICE_FILE,
		FileOrCatalogOrBlobOrSgnrOrCert: unsafe.Pointer(file),
		StateAction:                     windows.WTD_STATEACTION_VERIFY,
	}
	err = windows.WinVerifyTrustEx(windows.InvalidHWND, &windows.WINTRUST_ACTION_GENERIC_VERIFY_V2, data)
	defer runtime.KeepAlive(file)
	defer func() {
		data.StateAction = windows.WTD_STATEACTION_CLOSE
		windows.WinVerifyTrustEx(windows.InvalidHWND, &windows.WINTRUST_ACTION_GENERIC_VERIFY_V2, data)
	}()
	if err != nil {
		return "", err
	}
	prov, _, _ := provDataFromState.Call(uintptr(data.StateData))
	if prov == 0 {
		return "", errors.New("nothing is known of its signature")
	}
	sgnr, _, _ := provSignerFromData.Call(prov, 0, 0, 0)
	if sgnr == 0 {
		return "", errors.New("it has no signer")
	}
	ptr, _, _ := provCertFromSigner.Call(sgnr, 0)
	if ptr == 0 {
		return "", errors.New("its signer has no certificate")
	}
	// Windows' memory, not Go's, until the state is closed.
	cert := (*(**providerCert)(unsafe.Pointer(&ptr))).cert
	oid := append([]byte(oidOrganization), 0)
	buf := make([]uint16, 512)
	n := windows.CertGetNameString(cert, windows.CERT_NAME_ATTR_TYPE, 0, unsafe.Pointer(&oid[0]), &buf[0], uint32(len(buf)))
	if n <= 1 {
		return "", errors.New("its certificate names no organization")
	}
	return windows.UTF16ToString(buf[:n]), nil
}

// oidOrganization is a certificate subject's O.
const oidOrganization = "2.5.4.10"

// hide hides the folder: a dot doesn't, here.
func hide(dir string) {
	if p, err := windows.UTF16PtrFromString(dir); err == nil {
		windows.SetFileAttributes(p, windows.FILE_ATTRIBUTE_HIDDEN)
	}
}

// swap moves the running app to staging, which Windows allows where it
// allows neither replacing nor deleting it, and puts next in its place. Were
// that to fail, the old one is moved back. Not ReplaceFile: it would give the
// new file the old one's "downloaded from the internet" mark.
func swap(next, exe, staging string) error {
	old := filepath.Join(staging, "old.exe")
	if err := os.Rename(exe, old); err != nil {
		return err
	}
	if err := os.Rename(next, exe); err != nil {
		return errors.Join(err, os.Rename(old, exe))
	}
	return nil
}

// background is apart from this app's console, if it has one. No HideWindow:
// the app started so would open its own window hidden.
func background() *syscall.SysProcAttr {
	return &syscall.SysProcAttr{CreationFlags: windows.CREATE_NO_WINDOW | windows.CREATE_NEW_PROCESS_GROUP}
}

// waitForEnd waits for the process pid to end.
func waitForEnd(pid int, timeout time.Duration) error {
	h, err := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(pid))
	if errors.Is(err, windows.ERROR_INVALID_PARAMETER) {
		return nil // no such process anymore
	}
	if err != nil {
		return err
	}
	defer windows.CloseHandle(h)
	switch event, err := windows.WaitForSingleObject(h, uint32(timeout.Milliseconds())); {
	case err != nil:
		return err
	case event != windows.WAIT_OBJECT_0:
		return errors.New("the app that was updated is still running")
	}
	return nil
}
