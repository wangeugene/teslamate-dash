package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

type latestDayStore struct {
	Store
	date  time.Time
	carID *int
	calls int
}

func (s *latestDayStore) LatestActivityDate(ctx context.Context, id *int) (time.Time, error) {
	s.carID = id
	s.calls++
	return s.date, nil
}
func TestLatestDayCalendarBounds(t *testing.T) {
	for _, tc := range []struct{ zone, date, day, from, to string }{
		{"Asia/Shanghai", "2026-12-02T18:30:00Z", "2026-12-03", "2026-12-02T16:00:00Z", "2026-12-03T16:00:00Z"},
		{"UTC", "2026-12-02T18:30:00Z", "2026-12-02", "2026-12-02T00:00:00Z", "2026-12-03T00:00:00Z"},
		{"America/New_York", "2026-03-08T12:30:00Z", "2026-03-08", "2026-03-08T05:00:00Z", "2026-03-09T04:00:00Z"},
	} {
		t.Run(tc.zone, func(t *testing.T) {
			date, _ := time.Parse(time.RFC3339, tc.date)
			s := &latestDayStore{date: date}
			mux := http.NewServeMux()
			registerAPI(mux, s, Config{})
			result := httptest.NewRecorder()
			mux.ServeHTTP(result, httptest.NewRequest("GET", "/api/latest-day?car_id=7&timezone="+tc.zone, nil))
			var day map[string]string
			if err := json.Unmarshal(result.Body.Bytes(), &day); err != nil {
				t.Fatal(err)
			}
			if result.Code != 200 || day["date"] != tc.day || day["from"] != tc.from || day["to"] != tc.to {
				t.Fatalf("wrong day: %v", day)
			}
			if s.carID == nil || *s.carID != 7 {
				t.Fatal("car filter missing")
			}
			r := parseRange(httptest.NewRequest("GET", "/api/activities?from="+day["from"]+"&to="+day["to"], nil))
			if r.To.Format(time.RFC3339) != tc.to {
				t.Fatal("exclusive upper bound was extended")
			}
		})
	}
}
func TestLatestDayEmptyAndInvalidZone(t *testing.T) {
	s := &latestDayStore{}
	mux := http.NewServeMux()
	registerAPI(mux, s, Config{})
	result := httptest.NewRecorder()
	mux.ServeHTTP(result, httptest.NewRequest("GET", "/api/latest-day?car_id=7", nil))
	if result.Code != 200 || result.Body.String() != "null\n" {
		t.Fatal("empty history should return null")
	}
	result = httptest.NewRecorder()
	mux.ServeHTTP(result, httptest.NewRequest("GET", "/api/latest-day?timezone=Invalid/Nowhere", nil))
	if result.Code != 400 || s.calls != 1 {
		t.Fatal("invalid time zone must fail before querying data")
	}
	r := parseRange(httptest.NewRequest("GET", "/api/activities?to=2026-12-02", nil))
	if r.To.Format(time.RFC3339) != "2026-12-03T00:00:00Z" {
		t.Fatal("date-only upper bound must remain inclusive")
	}
}
func TestDemoLatestDayIncludesCharging(t *testing.T) {
	base := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	s := &demoStore{drives: []demoDrive{{start: base}}, charges: []demoCharge{{start: base.Add(24 * time.Hour)}}}
	got, err := s.LatestActivityDate(context.Background(), nil)
	if err != nil || !got.Equal(base.Add(24*time.Hour)) {
		t.Fatal("newer charging date was missed")
	}
	id := 99
	got, err = s.LatestActivityDate(context.Background(), &id)
	if !got.IsZero() || err != nil {
		t.Fatal("empty car must not use another car's day")
	}
}
