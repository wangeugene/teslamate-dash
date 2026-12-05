package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

type latestOnlyStore struct {
	Store
	calls int
	carID *int
}

func (s *latestOnlyStore) LatestDrive(ctx context.Context, r Range) (*Activity, error) {
	s.calls++
	s.carID = r.CarID
	return &Activity{ID: "d99", Kind: "drive", Coords: [][]float64{{116, 39, 20}, {116.01, 39.01, 30}}}, nil
}
func (s *latestOnlyStore) Featured() []string { return nil }
func TestLatestEndpointUsesOnlyLatestQuery(t *testing.T) {
	s := &latestOnlyStore{}
	mux := http.NewServeMux()
	registerAPI(mux, s, Config{})
	for i := 0; i < 2; i++ {
		recorder := httptest.NewRecorder()
		mux.ServeHTTP(recorder, httptest.NewRequest("GET", "/api/latest-drive?car_id=7", nil))
		var a Activity
		if err := json.Unmarshal(recorder.Body.Bytes(), &a); err != nil {
			t.Fatal(err)
		}
		if recorder.Code != 200 || a.ID != "d99" || len(a.Coords) != 2 {
			t.Fatalf("unexpected latest response: %s", recorder.Body.String())
		}
	}
	if s.calls != 2 || s.carID == nil || *s.carID != 7 {
		t.Fatal("latest query must be fresh and scoped to the selected car")
	}
}
func TestDemoLatestDriveAndEmptyCar(t *testing.T) {
	s := newDemoStore("km")
	r := Range{From: time.Date(2000, 1, 1, 0, 0, 0, 0, time.UTC), To: time.Now().Add(24 * time.Hour)}
	latest, err := s.LatestDrive(context.Background(), r)
	if err != nil || latest == nil || latest.Kind != "drive" {
		t.Fatalf("missing latest drive: %v", err)
	}
	all, _ := s.Activities(context.Background(), r, 100, time.Time{})
	for _, a := range all {
		if a.Kind == "drive" && a.Date.After(latest.Date) {
			t.Fatal("returned an older drive")
		}
	}
	id := 99
	r.CarID = &id
	latest, err = s.LatestDrive(context.Background(), r)
	if latest != nil || err != nil {
		t.Fatal("empty car should return no drive")
	}
}
