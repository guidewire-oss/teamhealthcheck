package dto

import (
	"encoding/json"
	"testing"
)

func TestEmptyPostWorkshopRadarSerializesEmptyArrays(t *testing.T) {
	raw, err := json.Marshal(ManagerRadarResponse{
		ManagerID:        "manager-1",
		AssessmentPeriod: "2026 H1",
	}.EmptyRadarArrays())
	if err != nil {
		t.Fatal(err)
	}
	var body map[string]json.RawMessage
	if err := json.Unmarshal(raw, &body); err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{"dimensions", "completedPeriods", "duplicateWorkshops"} {
		got, ok := body[field]
		if !ok {
			t.Fatalf("%s was omitted from %s", field, raw)
		}
		if string(got) != "[]" {
			t.Fatalf("%s = %s, want []", field, got)
		}
	}
}

func TestEmptyRadarArraysKeepsAPeriodWithNoPodsAsAnEmptyArray(t *testing.T) {
	raw, err := json.Marshal(ManagerRadarResponse{
		ManagerID: "manager-1",
		CompletedPeriods: []RadarPeriodGroup{{
			Period: "2026 H1",
		}},
	}.EmptyRadarArrays())
	if err != nil {
		t.Fatal(err)
	}
	var body struct {
		CompletedPeriods []struct {
			Pods json.RawMessage `json:"pods"`
		} `json:"completedPeriods"`
	}
	if err := json.Unmarshal(raw, &body); err != nil {
		t.Fatal(err)
	}
	if len(body.CompletedPeriods) != 1 || string(body.CompletedPeriods[0].Pods) != "[]" {
		t.Fatalf("pods = %s", raw)
	}
}
