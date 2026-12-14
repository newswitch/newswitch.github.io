package contracts

import (
	"errors"
	"testing"
	"time"
)

func TestCheckDispatch(t *testing.T) {
	now := time.Date(2026, 12, 14, 1, 0, 0, 0, time.UTC)
	valid := Lease{AttemptID: "attempt-a", Owner: "worker-a", Epoch: 1, Until: now.Add(time.Second)}
	expired := valid
	expired.Until = now
	noAttempt := valid
	noAttempt.AttemptID = ""
	noOwner := valid
	noOwner.Owner = ""
	noEpoch := valid
	noEpoch.Epoch = 0
	cases := []struct {
		name        string
		lease       Lease
		authorized  bool
		expectedUID string
		actualUID   string
		want        error
	}{
		{"allowed", valid, true, "uid-a", "uid-a", nil},
		{"denied", valid, false, "uid-a", "uid-a", ErrDenied},
		{"at-expiry", expired, true, "uid-a", "uid-a", ErrLease},
		{"no-attempt", noAttempt, true, "uid-a", "uid-a", ErrLease},
		{"no-owner", noOwner, true, "uid-a", "uid-a", ErrLease},
		{"zero-epoch", noEpoch, true, "uid-a", "uid-a", ErrLease},
		{"recreated-target", valid, true, "uid-a", "uid-b", ErrIdentity},
		{"missing-expected-identity", valid, true, "", "uid-a", ErrIdentity},
		{"missing-actual-identity", valid, true, "uid-a", "", ErrIdentity},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			got := CheckDispatch(now, test.lease, test.authorized, test.expectedUID, test.actualUID)
			if !errors.Is(got, test.want) {
				t.Fatalf("got %v, want %v", got, test.want)
			}
		})
	}
}
