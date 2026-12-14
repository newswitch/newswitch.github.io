package contracts

import (
	"context"
	"errors"
	"time"
)

type Target struct {
	CIID string
	UID  string
}

type Intent struct {
	TenantID      string
	TaskID        string
	ActionVersion string
	SnapshotHash  string
	OperationKey  string
}

type Lease struct {
	AttemptID string
	Owner     string
	Epoch     uint64
	Until     time.Time
}

type Receipt struct {
	ExternalID string
	State      string
	TargetUID  string
}

type Inventory interface {
	Get(context.Context, string, string) (Target, error)
}

type Authorizer interface {
	Validate(context.Context, Intent, Target) error
}

type StateStore interface {
	MarkUnknown(context.Context, string, string, string, uint64) error
}

type Executor interface {
	Start(context.Context, Intent, Target) (Receipt, error)
	Lookup(context.Context, string, string) (Receipt, error)
}

var (
	ErrDenied   = errors.New("authorization denied")
	ErrLease    = errors.New("invalid or expired lease")
	ErrIdentity = errors.New("target identity mismatch")
)

func CheckDispatch(now time.Time, lease Lease, authorized bool, expectedUID, actualUID string) error {
	if !authorized {
		return ErrDenied
	}
	if lease.AttemptID == "" || lease.Owner == "" || lease.Epoch == 0 || !now.Before(lease.Until) {
		return ErrLease
	}
	if expectedUID == "" || actualUID == "" || expectedUID != actualUID {
		return ErrIdentity
	}
	return nil
}
