package metadata

import (
	"encoding/json"
	"errors"
	"testing"
)

// The create form (creation-domain.ts hasUnsafeText) accepts line breaks and
// tabs in a description, and a zero width joiner between two characters that
// are neither control, format nor separator characters. These tests hold the
// three patch parsers to that rule.

type textParser struct {
	name  string
	parse func(fields map[string]any) (map[string]string, error)
}

func textParsers(t *testing.T) []textParser {
	t.Helper()
	encode := func(fields map[string]any) []byte {
		body := map[string]any{"expectedRevision": "0"}
		for k, v := range fields {
			body[k] = v
		}
		raw, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		return raw
	}
	strs := func(pairs ...any) map[string]string {
		out := map[string]string{}
		for i := 0; i < len(pairs); i += 2 {
			if v, ok := pairs[i+1].(*string); ok && v != nil {
				out[pairs[i].(string)] = *v
			}
		}
		return out
	}
	return []textParser{
		{"v1", func(fields map[string]any) (map[string]string, error) {
			// The first patch body carries a description only.
			if _, ok := fields["name"]; ok {
				return nil, errSkip
			}
			if _, ok := fields["symbol"]; ok {
				return nil, errSkip
			}
			p, err := ParsePatch(encode(fields))
			return strs("description", p.Description), err
		}},
		{"v2", func(fields map[string]any) (map[string]string, error) {
			p, err := ParseV2Patch(encode(fields))
			return strs("name", p.Name, "symbol", p.Symbol, "description", p.Description), err
		}},
		{"contract", func(fields map[string]any) (map[string]string, error) {
			mapped := map[string]any{}
			for k, v := range fields {
				switch k {
				case "name":
					k = "displayName"
				case "symbol":
					k = "displaySymbol"
				}
				mapped[k] = v
			}
			p, err := ParseV2ContractPatch(encode(mapped))
			return strs("name", p.Name, "symbol", p.Symbol, "description", p.Description), err
		}},
	}
}

var errSkip = errorString("field not carried by this patch body")

type errorString string

func (e errorString) Error() string { return string(e) }

func TestDescriptionAcceptsLineBreaks(t *testing.T) {
	for _, value := range []string{
		"first line\nsecond line",
		"windows\r\nline",
		"old mac\rline",
		"\tindented\n\n\tparagraph",
		"ends with a break\n",
		"\n",
	} {
		for _, parser := range textParsers(t) {
			got, err := parser.parse(map[string]any{"description": value})
			if err != nil {
				t.Errorf("%s: description %q refused: %v", parser.name, value, err)
				continue
			}
			if got["description"] != value {
				t.Errorf("%s: description %q stored as %q", parser.name, value, got["description"])
			}
		}
	}
}

func TestDescriptionRefusesOtherControls(t *testing.T) {
	for _, value := range []string{
		"nul\x00", "start\x01", "vertical\vtab", "form\ffeed", "escape\x1b[31m", "delete\x7f",
		"next\u0085line", "csi\u009b",
		"override\u202eevil", "embedding\u202aleft", "isolate\u2066x\u2069", "mark\u200fright", "mark\u200eleft",
		"zero\u200bwidth", "non\u200cjoiner", "bom\ufeff", "soft\u00adhyphen", "word\u2060joiner", "tag\U000e0041",
	} {
		for _, parser := range textParsers(t) {
			if _, err := parser.parse(map[string]any{"description": value}); err == nil {
				t.Errorf("%s: description %q accepted", parser.name, value)
			}
		}
	}
}

func TestNameRefusesLineBreak(t *testing.T) {
	for _, field := range []string{"name", "symbol"} {
		for _, brk := range []string{"\n", "\r", "\t", "\r\n"} {
			for _, parser := range textParsers(t) {
				// The same break is accepted in the description of the same
				// patch, so the refusal comes from the name or ticker itself.
				if _, err := parser.parse(map[string]any{field: "AB", "description": "A" + brk + "B"}); errors.Is(err, errSkip) {
					continue
				} else if err != nil {
					t.Errorf("%s: description break %q refused: %v", parser.name, brk, err)
				}
				if _, err := parser.parse(map[string]any{field: "A" + brk + "B", "description": "A" + brk + "B"}); err == nil {
					t.Errorf("%s: %s with %q accepted", parser.name, field, brk)
				}
				if _, err := parser.parse(map[string]any{field: brk + "AB"}); err == nil {
					t.Errorf("%s: %s with leading %q accepted", parser.name, field, brk)
				}
			}
		}
	}
	if _, err := ParseV2Patch([]byte(`{"expectedRevision":"0","tags":["a\nb"]}`)); err == nil {
		t.Error("tag with a line break accepted")
	}
}

func TestJoinedEmojiFollowsTheWebRule(t *testing.T) {
	const zwj = "\u200d"
	for _, tc := range []struct {
		value  string
		accept bool
	}{
		{"\U0001F469" + zwj + "\U0001F4BB", true},                      // woman technologist
		{"\U0001F468" + zwj + "\U0001F469" + zwj + "\U0001F467", true}, // family
		{"\U0001F3F3\ufe0f" + zwj + "\U0001F308", true},                // rainbow flag: variation selector is Mn
		{"a" + zwj + "b", true},                                        // ligature
		{"e\u0301" + zwj + "x", true},                                  // combining mark before the joiner
		{zwj, false},                                                   // alone
		{zwj + "a", false},                                             // leading
		{"a" + zwj, false},                                             // trailing
		{"a" + zwj + zwj + "b", false},                                 // doubled
		{"a " + zwj + "b", false},                                      // after a space separator
		{"a" + zwj + "\u00a0b", false},                                 // before a no-break space
		{"a" + zwj + "\u3000b", false},                                 // before an ideographic space
		{"a\u202e" + zwj + "b", false},                                 // after a format character
		{"a" + zwj + "\u200bb", false},                                 // before a format character
		{"\U0001F469" + zwj + "\U0001F4BB\u202e", false},               // joined emoji beside a direction override
	} {
		for _, field := range []string{"name", "description"} {
			for _, parser := range textParsers(t) {
				got, err := parser.parse(map[string]any{field: tc.value})
				if errors.Is(err, errSkip) {
					continue
				}
				if tc.accept && err != nil {
					t.Errorf("%s: %s %q refused: %v", parser.name, field, tc.value, err)
				}
				if !tc.accept && err == nil {
					t.Errorf("%s: %s %q accepted as %q", parser.name, field, tc.value, got[field])
				}
			}
		}
	}
	// A description is multiline, but a joiner next to a line break or tab is
	// still a hidden joiner, as in the web rule.
	for _, value := range []string{"a" + zwj + "\nb", "a\n" + zwj + "b", "a\t" + zwj + "b"} {
		for _, parser := range textParsers(t) {
			if _, err := parser.parse(map[string]any{"description": value}); err == nil {
				t.Errorf("%s: description %q accepted", parser.name, value)
			}
		}
	}
}

// TestDecomposedNameIsStoredComposed records, without changing it, that the
// service stores names and descriptions in NFC: a name sent decomposed comes
// back composed and so differs from the draft the web compares it with.
func TestDecomposedNameIsStoredComposed(t *testing.T) {
	sent := "Cafe\u0301"
	for _, parser := range textParsers(t) {
		got, err := parser.parse(map[string]any{"name": sent, "description": sent})
		if errors.Is(err, errSkip) {
			got, err = parser.parse(map[string]any{"description": sent})
		}
		if err != nil {
			t.Fatalf("%s: %v", parser.name, err)
		}
		for field, value := range got {
			if value == sent {
				t.Errorf("%s: %s kept the decomposed form", parser.name, field)
			}
			if value != "Caf\u00e9" {
				t.Errorf("%s: %s stored as %q, want the composed form", parser.name, field, value)
			}
		}
	}
}
