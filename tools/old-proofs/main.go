// Command old-proofs answers the five proof checks that the retired
// layerxVerify address (0x1012) used to answer, on your own machine. It reads
// one JSON request, asks no network and holds no key.
package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"time"
)

const (
	exitValid   = 0
	exitInput   = 2
	exitRefused = 3

	// maxRequestBytes leaves room for a 1 MiB message as hex.
	maxRequestBytes = 4 << 20
)

// answer is the printed result. Facts are present only when valid is true.
type answer struct {
	Name         string         `json:"name"`
	Valid        bool           `json:"valid"`
	Reason       string         `json:"reason,omitempty"`
	Facts        map[string]any `json:"facts,omitempty"`
	Proves       string         `json:"proves,omitempty"`
	DoesNotProve string         `json:"doesNotProve,omitempty"`
}

func main() { os.Exit(run(os.Args[1:], os.Stdin, os.Stdout, os.Stderr, time.Now())) }

func usage(w io.Writer) {
	fmt.Fprintln(w, "usage: old-proofs NAME FILE.json   (FILE - reads standard input)")
	for _, name := range names() {
		fmt.Fprintf(w, "  %s: %s\n", name, strings.Join(checks[name].fields, ", "))
	}
}

func run(args []string, stdin io.Reader, stdout, stderr io.Writer, now time.Time) int {
	if len(args) != 2 {
		usage(stderr)
		return exitInput
	}
	name := args[0]
	if _, ok := checks[name]; !ok {
		fmt.Fprintf(stderr, "old-proofs: unknown name %q\n", name)
		usage(stderr)
		return exitInput
	}
	source := stdin
	if args[1] != "-" {
		file, err := os.Open(args[1])
		if err != nil {
			fmt.Fprintln(stderr, "old-proofs:", err)
			return exitInput
		}
		defer file.Close()
		source = file
	}
	raw, err := io.ReadAll(io.LimitReader(source, maxRequestBytes+1))
	if err == nil && len(raw) > maxRequestBytes {
		err = badInput("the request is larger than %d bytes", maxRequestBytes)
	}
	var result answer
	if err == nil {
		result, err = decide(name, raw, now)
	}
	if err != nil {
		fmt.Fprintln(stderr, "old-proofs:", err)
		return exitInput
	}
	encoder := json.NewEncoder(stdout)
	encoder.SetIndent("", "  ")
	encoder.SetEscapeHTML(false)
	if err := encoder.Encode(result); err != nil {
		fmt.Fprintln(stderr, "old-proofs:", err)
		return exitInput
	}
	if !result.Valid {
		return exitRefused
	}
	return exitValid
}

// parse reads one flat JSON object with exactly the given fields, each once.
func parse(raw []byte, wanted []string) (map[string]any, error) {
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	if token, err := decoder.Token(); err != nil || token != json.Delim('{') {
		return nil, badInput("the request must be one JSON object")
	}
	known := map[string]bool{}
	for _, name := range wanted {
		known[name] = true
	}
	fields := map[string]any{}
	for decoder.More() {
		token, err := decoder.Token()
		if err != nil {
			return nil, badInput("the request is not valid JSON")
		}
		name, _ := token.(string)
		if !known[name] {
			return nil, badInput("unknown field %q", name)
		}
		if _, twice := fields[name]; twice {
			return nil, badInput("field %q is given twice", name)
		}
		var value any
		if err := decoder.Decode(&value); err != nil {
			return nil, badInput("the request is not valid JSON")
		}
		fields[name] = value
	}
	if _, err := decoder.Token(); err != nil {
		return nil, badInput("the request is not valid JSON")
	}
	if _, err := decoder.Token(); err != io.EOF {
		return nil, badInput("there is more after the JSON object")
	}
	for _, name := range wanted {
		if _, ok := fields[name]; !ok {
			return nil, badInput("field %q is missing", name)
		}
	}
	return fields, nil
}

func decide(name string, raw []byte, now time.Time) (answer, error) {
	c := checks[name]
	fields, err := parse(raw, c.fields)
	if err != nil {
		return answer{}, err
	}
	facts, err := c.run(&input{fields: fields, now: now})
	var wrong inputError
	if errors.As(err, &wrong) {
		return answer{}, err
	}
	if err != nil {
		return answer{Name: name, Reason: err.Error()}, nil
	}
	if facts["domainTag"] == "none" {
		c.proves, c.doesNotProve = rawProves, rawDoesNotProve
	}
	return answer{Name: name, Valid: true, Facts: facts, Proves: c.proves, DoesNotProve: c.doesNotProve}, nil
}
