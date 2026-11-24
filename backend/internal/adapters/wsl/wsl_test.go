package wsl

import (
	"path/filepath"
	"slices"
	"testing"
)

func TestParseRoot(t *testing.T) {
	for _, tc := range []struct {
		path, distro string
		ok           bool
	}{
		{`\\wsl.localhost\Ubuntu\home\me\.kube\config`, "Ubuntu", true},
		{`\\WSL$\Debian\home\me\.kube\config`, "Debian", true},
		{`//wsl.localhost/Ubuntu-24.04/home/me/.kube/config`, "Ubuntu-24.04", true},
		{`\\wsl.localhost\`, "", false},
		{`C:\Users\me\.kube\config`, "", false},
		{"", "", false},
	} {
		distro, ok := ParseRoot(tc.path)
		if distro != tc.distro || ok != tc.ok {
			t.Errorf("ParseRoot(%q) = %q, %v; want %q, %v", tc.path, distro, ok, tc.distro, tc.ok)
		}
	}
}

func TestPaths(t *testing.T) {
	root := t.TempDir()
	d := &Distro{Name: "Ubuntu", Root: root, Kubeconfigs: []string{"/home/me/.kube/config"}}
	win := d.WindowsPath("/home/me/.kube/../certs/ca.crt")
	if want := filepath.Join(root, "home", "me", "certs", "ca.crt"); win != want {
		t.Errorf("WindowsPath = %q, want %q", win, want)
	}
	if p, ok := d.LinuxPath(win); !ok || p != "/home/me/certs/ca.crt" {
		t.Errorf("LinuxPath(%q) = %q, %v", win, p, ok)
	}
	for _, outside := range []string{root, root + "x/a", filepath.Join(filepath.Dir(root), "other")} {
		if p, ok := d.LinuxPath(outside); ok {
			t.Errorf("LinuxPath(%q) = %q, want none: not in the distro", outside, p)
		}
	}
	if got := d.KubeconfigFiles(); !slices.Equal(got, []string{filepath.Join(root, "home", "me", ".kube", "config")}) {
		t.Errorf("KubeconfigFiles = %v", got)
	}
}

func TestEnv(t *testing.T) {
	out := []byte("Welcome to Ubuntu!\n" + envMarker + "\n" +
		"WSL_DISTRO_NAME=Ubuntu\x00HOME=/home/me\x00PATH=/usr/bin:/home/me/google-cloud-sdk/bin\x00KUBECONFIG=/home/me/a:relative:/home/me/b\x00X=a=b\x00")
	env, err := parseEnv(out)
	if err != nil {
		t.Fatal(err)
	}
	if env["X"] != "a=b" {
		t.Errorf("X = %q", env["X"])
	}
	d, err := fromEnv(env)
	if err != nil {
		t.Fatal(err)
	}
	if d.Name != "Ubuntu" || d.PATH != "/usr/bin:/home/me/google-cloud-sdk/bin" || !slices.Equal(d.Kubeconfigs, []string{"/home/me/a", "/home/me/b"}) {
		t.Errorf("fromEnv = %+v", d)
	}

	delete(env, "KUBECONFIG")
	if d, _ := fromEnv(env); !slices.Equal(d.Kubeconfigs, []string{"/home/me/.kube/config"}) {
		t.Errorf("no $KUBECONFIG: %v, want ~/.kube/config", d.Kubeconfigs)
	}
	if _, err := parseEnv([]byte("no marker")); err == nil {
		t.Error("parseEnv without the marker: want an error")
	}
	if _, err := fromEnv(map[string]string{"HOME": "/home/me"}); err == nil {
		t.Error("fromEnv without WSL_DISTRO_NAME: want an error")
	}
}

func TestExec(t *testing.T) {
	d := &Distro{Name: "Ubuntu", PATH: "/usr/bin", helper: `C:\Kubernetic.exe`}
	cmd, args := d.Exec("gke-gcloud-auth-plugin", []string{"--flag"})
	if cmd != `C:\Kubernetic.exe` || !slices.Equal(args, []string{ExecCommand, "Ubuntu", "/usr/bin", "gke-gcloud-auth-plugin", "--flag"}) {
		t.Errorf("Exec = %q %v", cmd, args)
	}
}
