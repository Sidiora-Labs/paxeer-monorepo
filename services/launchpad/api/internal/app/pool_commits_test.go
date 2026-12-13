package app

import "testing"

func TestPoolCommitWake(t *testing.T) {
	var commits poolCommits
	a, release := commits.watch("a")
	b, cancel := commits.watch("a")
	other, finish := commits.watch("b")
	cancel()
	commits.signal("a")
	if a != b || len(commits.pending) != 1 {
		t.Fatal("shared registration not released")
	}
	select {
	case <-a:
	default:
		t.Fatal("missed commit")
	}
	select {
	case <-other:
		t.Fatal("wrong market")
	default:
	}
	next, stop := commits.watch("a")
	release()
	commits.signal("a")
	select {
	case <-next:
	default:
		t.Fatal("late release lost the next commit")
	}
	finish()
	stop()
	if len(commits.pending) != 0 {
		t.Fatal("registration leak")
	}
}
