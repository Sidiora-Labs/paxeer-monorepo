package cosmovisor

import (
	"archive/tar"
	"archive/zip"
	"compress/bzip2"
	"compress/gzip"
	"errors"
	"io"
	"os"
	"path"
	"path/filepath"
	"strings"

	"github.com/klauspost/compress/zstd"
	"github.com/ulikunitz/xz"
)

// installPayload reads only verified bytes and writes one fixed staging path.
func installPayload(payload *os.File, name, dest string) error {
	out, err := os.OpenFile(dest, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	err = unpack(payload, strings.ToLower(name), out)
	closeErr := out.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	info, err := os.Stat(dest)
	if err != nil {
		return err
	}
	if info.Size() == 0 {
		return errors.New("empty executable")
	}
	return os.Chmod(dest, 0755)
}

func unpack(payload *os.File, name string, out *os.File) error {
	selection := archiveSelection{out: out, daemon: filepath.Base(out.Name())}
	var src io.Reader = payload
	ext := path.Ext(name)
	switch ext {
	case ".zip":
		info, err := payload.Stat()
		if err != nil {
			return err
		}
		archive, err := zip.NewReader(payload, info.Size())
		if err != nil {
			return err
		}
		for _, file := range archive.File {
			if file.FileInfo().IsDir() {
				continue
			}
			if !file.Mode().IsRegular() {
				return errors.New("non-regular zip entry")
			}
			r, err := file.Open()
			if err != nil {
				return err
			}
			err = selection.consider(file.Name, r)
			r.Close()
			if err != nil {
				return err
			}
		}
		return selection.validate()
	case ".gz", ".tgz":
		r, err := gzip.NewReader(payload)
		if err != nil {
			return err
		}
		defer r.Close()
		src = r
	case ".bz2", ".tbz2", ".tbz":
		src = bzip2.NewReader(payload)
	case ".xz", ".txz":
		r, err := xz.NewReader(payload)
		if err != nil {
			return err
		}
		src = r
	case ".zst", ".tzst":
		r, err := zstd.NewReader(payload)
		if err != nil {
			return err
		}
		defer r.Close()
		src = r
	}
	isTar := ext == ".tar"
	switch ext {
	case ".tgz", ".tbz", ".tbz2", ".txz", ".tzst":
		isTar = true
	case ".gz", ".bz2", ".xz", ".zst":
		isTar = strings.HasSuffix(strings.TrimSuffix(name, ext), ".tar")
	}
	if isTar {
		tr := tar.NewReader(src)
		for {
			h, err := tr.Next()
			if err == io.EOF {
				break
			}
			if err != nil {
				return err
			}
			switch h.Typeflag {
			case tar.TypeDir:
				continue
			case tar.TypeReg:
				if err := selection.consider(h.Name, tr); err != nil {
					return err
				}
			default:
				return errors.New("non-regular tar entry")
			}
		}
		// Finish the compression stream to check its trailer.
		if _, err := io.Copy(io.Discard, src); err != nil {
			return err
		}
		return selection.validate()
	}
	_, err := io.Copy(out, src)
	return err
}

type archiveSelection struct {
	out     *os.File
	daemon  string
	count   int
	matched bool
}

// A lone file can have any name. Keep the first candidate until we find
// the daemon, so even a streaming tar needs only one pass.
func (s *archiveSelection) consider(name string, src io.Reader) error {
	name = strings.TrimPrefix(name, "./")
	if !filepath.IsLocal(name) || path.Clean(name) != name || strings.Contains(name, "\\") {
		return errors.New("invalid archive path")
	}
	s.count++
	if name == s.daemon || name == "bin/"+s.daemon {
		if s.matched {
			return errors.New("ambiguous daemon in archive")
		}
		s.matched = true
	} else if s.count > 1 {
		return nil
	}
	if s.count > 1 {
		if err := s.out.Truncate(0); err != nil {
			return err
		}
		if _, err := s.out.Seek(0, io.SeekStart); err != nil {
			return err
		}
	}
	_, err := io.Copy(s.out, src)
	return err
}

func (s *archiveSelection) validate() error {
	if s.count != 1 && !s.matched {
		return errors.New("daemon missing from archive")
	}
	return nil
}
