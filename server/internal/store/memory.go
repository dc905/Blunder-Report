package store

import (
	"context"
	"fmt"
	"slices"
	"sync"
	"time"
)

// Memory is an in-memory Store for tests and local development without MySQL.
type Memory struct {
	mu       sync.Mutex
	archives map[string]Archives
	months   map[string]Month
	reports  map[string]Report
}

func NewMemory() *Memory {
	return &Memory{archives: map[string]Archives{}, months: map[string]Month{}, reports: map[string]Report{}}
}

func monthKey(username string, year, month int) string {
	return fmt.Sprintf("%s/%d/%d", username, year, month)
}

func (m *Memory) GetArchives(_ context.Context, username string) (*Archives, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	a, ok := m.archives[username]
	if !ok {
		return nil, nil
	}
	a.Months = slices.Clone(a.Months)
	return &a, nil
}

func (m *Memory) PutArchives(_ context.Context, username string, a Archives) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	a.Months = slices.Clone(a.Months)
	m.archives[username] = a
	return nil
}

func (m *Memory) GetMonth(_ context.Context, username string, year, month int) (*Month, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	mo, ok := m.months[monthKey(username, year, month)]
	if !ok {
		return nil, nil
	}
	mo.Games = slices.Clone(mo.Games)
	return &mo, nil
}

func (m *Memory) PutMonth(_ context.Context, mo Month) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	mo.Games = slices.Clone(mo.Games)
	m.months[monthKey(mo.Username, mo.Year, mo.Month)] = mo
	return nil
}

func (m *Memory) TouchMonth(_ context.Context, username string, year, month int, at time.Time) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	k := monthKey(username, year, month)
	mo, ok := m.months[k]
	if !ok {
		return ErrNotFound
	}
	mo.FetchedAt = at
	m.months[k] = mo
	return nil
}

func (m *Memory) CreateReport(_ context.Context, r Report) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if _, exists := m.reports[r.ID]; exists {
		return fmt.Errorf("store: report %s already exists", r.ID)
	}
	r.Data = slices.Clone(r.Data)
	m.reports[r.ID] = r
	return nil
}

func (m *Memory) GetReport(_ context.Context, id string) (*Report, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	r, ok := m.reports[id]
	if !ok {
		return nil, ErrNotFound
	}
	return &r, nil
}
