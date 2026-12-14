package notices

import (
	"bytes"
	"errors"
	"strings"
	"testing"
	"testing/fstest"
)

func TestEncodeDecode(t *testing.T) {
	n := Notices{
		Notice: "Kubernetic\n", License: "Apache\n", EELicense: "EE\n",
		Packages: []Package{
			{Name: "k8s.io/client-go", Version: "v0.37.3", Ecosystem: "go", License: "Apache-2.0", Files: []File{{Name: "LICENSE", Text: "Apache License\n"}}},
			{Name: "react", Version: "19.3.1", Ecosystem: "npm", License: "MIT", Files: []File{{Name: "LICENSE", Text: "MIT License\n"}, {Name: "NOTICE", Text: "React\n"}}},
		},
	}
	var buf bytes.Buffer
	if err := Encode(&buf, n); err != nil {
		t.Fatal(err)
	}
	got, err := read(fstest.MapFS{"dist/" + FileName: {Data: buf.Bytes()}})
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Packages) != 2 || got.Packages[1].Files[1].Text != "React\n" || got.Notice != n.Notice {
		t.Fatalf("got %+v", got)
	}

	// The list first, then each package's files, as written.
	text := got.ThirdParty()
	for _, want := range []string{"  k8s.io/client-go v0.37.3 (Apache-2.0)\n", "\nreact 19.3.1 (MIT, npm)\n", "--- NOTICE\n\nReact\n"} {
		if !strings.Contains(text, want) {
			t.Errorf("ThirdParty lacks %q", want)
		}
	}
	// Everything: NOTICE first, the third-party notices last.
	all := got.Text()
	if !strings.HasPrefix(all, rule+"\nNOTICE\n") || !strings.Contains(all, "ee/LICENSE (Kubernetic Enterprise Edition)") || !strings.HasSuffix(all, "MIT License\n\n--- NOTICE\n\nReact\n\n") {
		t.Errorf("Text = %q", all)
	}
}

func TestMissing(t *testing.T) {
	if _, err := read(fstest.MapFS{"dist/.gitkeep": {}}); !errors.Is(err, ErrMissing) {
		t.Fatalf("err = %v, want ErrMissing", err)
	}
}
