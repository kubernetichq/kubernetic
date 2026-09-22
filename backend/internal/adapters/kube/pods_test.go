package kube

import (
	"slices"
	"strings"
	"testing"
)

func TestEachLine(t *testing.T) {
	long := strings.Repeat("x", maxLogLine+10)
	tests := []struct {
		name, in string
		want     []string
	}{
		{"lines", "a\nb\r\nc\n", []string{"a", "b", "c"}},
		{"last line without newline", "a\nb", []string{"a", "b"}},
		{"empty lines kept", "a\n\nb\n", []string{"a", "", "b"}},
		{"nothing", "", nil},
		{"too long a line is cut, and the next one follows", "a\n" + long + "\nb\n", []string{"a", long[:maxLogLine] + truncatedMark, "b"}},
		{"too long a last line", long, []string{long[:maxLogLine] + truncatedMark}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var got []string
			if err := eachLine(strings.NewReader(tt.in), func(l string) { got = append(got, l) }); err != nil {
				t.Fatal(err)
			}
			if !slices.Equal(got, tt.want) {
				t.Fatalf("got %d lines %.80q, want %d %.80q", len(got), got, len(tt.want), tt.want)
			}
		})
	}
}
