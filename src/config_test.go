package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestBrowserMapKeyIsRuntimeConfiguration(t *testing.T) {
	t.Setenv("BMAP_KEY", "SyntheticBrowserAK")
	t.Setenv("DATABASE_PASS", "private-database-password")
	cfg := loadConfig()
	if cfg.BaiduMapKey != "SyntheticBrowserAK" {
		t.Fatal("BMAP_KEY was not loaded at runtime")
	}
	mux := http.NewServeMux()
	registerAPI(mux, newDemoStore("km"), cfg)
	recorder := httptest.NewRecorder()
	mux.ServeHTTP(recorder, httptest.NewRequest("GET", "/api/config", nil))
	var config map[string]any
	if err := json.Unmarshal(recorder.Body.Bytes(), &config); err != nil {
		t.Fatal(err)
	}
	if config["baidu_map_key"] != "SyntheticBrowserAK" {
		t.Fatal("Browser key missing from public frontend configuration")
	}
	for _, value := range config {
		if value == "private-database-password" {
			t.Fatal("Database credential exposed to browser")
		}
	}
}
