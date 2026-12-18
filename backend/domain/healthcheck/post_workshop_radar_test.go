package healthcheck

import "testing"

func workshop(teamID, name, period, session, dimension string, score float64, hasScore bool) RadarInputRow {
	return RadarInputRow{
		TeamID: teamID, TeamName: name, Period: period, SessionID: session,
		DimensionID: dimension, Score: score, HasScore: hasScore,
	}
}

func TestPostWorkshopRadarUsesContributingPodsNotAuthorizedPods(t *testing.T) {
	rows := make([]RadarInputRow, 0, 20)
	for i := 0; i < 10; i++ {
		id := string(rune('a' + i))
		rows = append(rows, workshop("pod-"+id, "Pod "+id, "2026 H1", "s-"+id, "fun", 2, true))
	}
	for i := 0; i < 10; i++ {
		id := string(rune('A' + i))
		rows = append(rows, workshop("idle-"+id, "Idle "+id, "2026 H1", "idle-"+id, "", 0, false))
	}
	radar := AggregatePostWorkshopRadar(rows, false)
	fun := findDimension(t, radar, "fun")
	if fun.AvgScore != 2 {
		t.Fatalf("fun average = %v, want 2 from 10 contributing pods", fun.AvgScore)
	}
	if fun.ResponseCount != 10 {
		t.Fatalf("fun denominator = %d, want 10", fun.ResponseCount)
	}
	if len(radar.Periods) != 1 || len(radar.Periods[0].Pods) != 20 {
		t.Fatalf("completion list = %+v, want all 20 completed workshops", radar.Periods)
	}
}

func TestPostWorkshopRadarExcludesMissingDimensionFromThatAverageOnly(t *testing.T) {
	rows := []RadarInputRow{
		workshop("a", "A", "2026 H1", "sa", "fun", 3, true),
		workshop("a", "A", "2026 H1", "sa", "speed", 1, true),
		workshop("b", "B", "2026 H1", "sb", "fun", 1, true),
	}
	radar := AggregatePostWorkshopRadar(rows, false)
	fun := findDimension(t, radar, "fun")
	speed := findDimension(t, radar, "speed")
	if fun.AvgScore != 2 || fun.ResponseCount != 2 {
		t.Fatalf("fun = %+v, want 2 across 2 pods", fun)
	}
	if speed.AvgScore != 1 || speed.ResponseCount != 1 {
		t.Fatalf("speed = %+v, want 1 across the one pod that scored it", speed)
	}
	if len(radar.Periods[0].Pods) != 2 {
		t.Fatalf("both completed pods should stay listed, got %+v", radar.Periods[0].Pods)
	}
}

func TestPostWorkshopRadarAveragesPeriodsEqually(t *testing.T) {
	rows := []RadarInputRow{
		workshop("a", "A", "2026 H1", "a1", "fun", 1, true),
		workshop("b", "B", "2026 H1", "b1", "fun", 1, true),
	}
	for _, id := range []string{"c", "d", "e", "f", "g", "h", "i", "j"} {
		rows = append(rows, workshop(id, id, "2026 H2", "s-"+id, "fun", 3, true))
	}
	// A second dimension exists only in H2, so H1 must not count as zero for it.
	rows = append(rows, workshop("c", "c", "2026 H2", "s-c", "speed", 2, true))
	radar := AggregatePostWorkshopRadar(rows, true)
	fun := findDimension(t, radar, "fun")
	if fun.AvgScore != 2 {
		t.Fatalf("fun all-periods = %v, want 2.0, not the pooled 2.6", fun.AvgScore)
	}
	if fun.ResponseCount != 2 {
		t.Fatalf("fun period denominator = %d, want 2", fun.ResponseCount)
	}
	speed := findDimension(t, radar, "speed")
	if speed.AvgScore != 2 || speed.ResponseCount != 1 {
		t.Fatalf("speed = %+v, want only H2 and no zero for H1", speed)
	}
	if radar.Periods[0].Period != "2026 H1" || radar.Periods[1].Period != "2026 H2" {
		t.Fatalf("periods out of order: %+v", radar.Periods)
	}
	if len(radar.Periods[0].Pods) != 2 || len(radar.Periods[1].Pods) != 8 {
		t.Fatalf("group sizes = %d and %d", len(radar.Periods[0].Pods), len(radar.Periods[1].Pods))
	}
}

func TestPostWorkshopRadarKeepsScorelessWorkshopAndCollapsesDuplicateAnswers(t *testing.T) {
	rows := []RadarInputRow{
		workshop("a", "A", "2026 H1", "sa", "", 0, false),
		workshop("b", "B", "2026 H1", "sb", "fun", 1, true),
		workshop("b", "B", "2026 H1", "sb", "fun", 3, true),
	}
	radar := AggregatePostWorkshopRadar(rows, false)
	fun := findDimension(t, radar, "fun")
	if fun.AvgScore != 2 || fun.ResponseCount != 1 {
		t.Fatalf("duplicate answers inflated the pod count: %+v", fun)
	}
	var scoreless RadarPod
	for _, pod := range radar.Periods[0].Pods {
		if pod.TeamID == "a" {
			scoreless = pod
		}
	}
	if scoreless.TeamID == "" || scoreless.HasScore {
		t.Fatalf("scoreless workshop = %+v", scoreless)
	}
	if len(radar.DuplicateWorkshops) != 0 {
		t.Fatalf("one session with two answer rows is not a duplicate workshop: %+v", radar.DuplicateWorkshops)
	}
}

func TestPostWorkshopRadarReportsDuplicateSessionsWithoutDroppingOne(t *testing.T) {
	rows := []RadarInputRow{
		workshop("a", "A", "2026 H1", "s1", "fun", 1, true),
		workshop("a", "A", "2026 H1", "s2", "fun", 3, true),
	}
	radar := AggregatePostWorkshopRadar(rows, false)
	if len(radar.DuplicateWorkshops) != 1 || radar.DuplicateWorkshops[0].SessionCount != 2 {
		t.Fatalf("anomaly = %+v", radar.DuplicateWorkshops)
	}
	fun := findDimension(t, radar, "fun")
	if fun.ResponseCount != 1 || fun.AvgScore != 2 {
		t.Fatalf("pod should count once with both sessions' scores averaged, got %+v", fun)
	}
	if len(radar.Periods[0].Pods) != 1 {
		t.Fatalf("pod listed %d times", len(radar.Periods[0].Pods))
	}
}

func TestPostWorkshopRadarHasNoDataWhenNothingIsValid(t *testing.T) {
	radar := AggregatePostWorkshopRadar(nil, true)
	if len(radar.Dimensions) != 0 || len(radar.Periods) != 0 {
		t.Fatalf("empty input produced %+v", radar)
	}
	radar = AggregatePostWorkshopRadar([]RadarInputRow{
		workshop("a", "A", "2026 H1", "sa", "fun", 0, true),
	}, false)
	if len(radar.Dimensions) != 0 {
		t.Fatalf("zero score became a dimension: %+v", radar.Dimensions)
	}
	if len(radar.Periods[0].Pods) != 1 || radar.Periods[0].Pods[0].HasScore {
		t.Fatalf("zero score should remain a scoreless completion, got %+v", radar.Periods)
	}
}

func findDimension(t *testing.T, radar PostWorkshopRadar, id string) DimensionSummary {
	t.Helper()
	for _, dimension := range radar.Dimensions {
		if dimension.DimensionID == id {
			return dimension
		}
	}
	t.Fatalf("missing dimension %s in %+v", id, radar.Dimensions)
	return DimensionSummary{}
}
