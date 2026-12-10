package healthcheck

import "sort"

// RadarInputRow is one score row, or a scoreless completed workshop when DimensionID is empty.
// Rows are already limited to completed post-workshop sessions in the caller's authorized scope.
type RadarInputRow struct {
	TeamID      string
	TeamName    string
	Period      string
	SessionID   string
	DimensionID string
	Score       float64
	HasScore    bool
}

// RadarPod is one authorized pod with a completed post-workshop session in a period.
type RadarPod struct {
	TeamID   string
	TeamName string
	HasScore bool
}

// RadarPeriodGroup lists the pods that completed a workshop in one assessment period.
type RadarPeriodGroup struct {
	Period string
	Pods   []RadarPod
}

// DuplicateWorkshop reports more than one completed post-workshop session for a pod and period.
// The pod is still counted once. No session is dropped as "latest".
type DuplicateWorkshop struct {
	TeamID       string
	TeamName     string
	Period       string
	SessionCount int
}

// PostWorkshopRadar is the equal-pod, and for all periods equal-period, radar aggregate.
type PostWorkshopRadar struct {
	Dimensions         []DimensionSummary
	Periods            []RadarPeriodGroup
	DuplicateWorkshops []DuplicateWorkshop
}

type podDimensionScore struct {
	sum   float64
	count int
}

// AggregatePostWorkshopRadar averages completed post-workshop scores.
//
// A selected period (equalPeriods == false) gives each pod with a valid score for that
// dimension equal weight. All periods (equalPeriods == true) first averages pods within
// each period, then averages those period results equally. Missing scores are omitted,
// not treated as zero. Duplicate answer rows inside one pod and period are averaged into
// that pod's single score so they do not increase the pod count.
func AggregatePostWorkshopRadar(rows []RadarInputRow, equalPeriods bool) PostWorkshopRadar {
	type periodTeam struct {
		period string
		teamID string
	}

	sessions := map[periodTeam]map[string]struct{}{}
	names := map[periodTeam]string{}
	hasScore := map[periodTeam]bool{}
	podScores := map[periodTeam]map[string]*podDimensionScore{}

	for _, row := range rows {
		if row.TeamID == "" || row.Period == "" || row.SessionID == "" {
			continue
		}
		key := periodTeam{period: row.Period, teamID: row.TeamID}
		if sessions[key] == nil {
			sessions[key] = map[string]struct{}{}
		}
		sessions[key][row.SessionID] = struct{}{}
		if row.TeamName != "" {
			names[key] = row.TeamName
		}
		if !row.HasScore || !validRadarScore(row.Score) || row.DimensionID == "" {
			continue
		}
		hasScore[key] = true
		if podScores[key] == nil {
			podScores[key] = map[string]*podDimensionScore{}
		}
		cell := podScores[key][row.DimensionID]
		if cell == nil {
			cell = &podDimensionScore{}
			podScores[key][row.DimensionID] = cell
		}
		cell.sum += row.Score
		cell.count++
	}

	periodOrder := map[string]struct{}{}
	podsByPeriod := map[string][]RadarPod{}
	var duplicates []DuplicateWorkshop
	for key, sessionIDs := range sessions {
		periodOrder[key.period] = struct{}{}
		// A completed workshop stays listed when a dimension score is missing.
		// Missing scores are left out of that dimension's average.
		podsByPeriod[key.period] = append(podsByPeriod[key.period], RadarPod{
			TeamID:   key.teamID,
			TeamName: names[key],
			HasScore: hasScore[key],
		})
		if len(sessionIDs) > 1 {
			duplicates = append(duplicates, DuplicateWorkshop{
				TeamID:       key.teamID,
				TeamName:     names[key],
				Period:       key.period,
				SessionCount: len(sessionIDs),
			})
		}
	}

	periods := make([]string, 0, len(periodOrder))
	for period := range periodOrder {
		periods = append(periods, period)
	}
	sortRadarPeriods(periods)
	groups := make([]RadarPeriodGroup, 0, len(periods))
	for _, period := range periods {
		pods := podsByPeriod[period]
		sort.SliceStable(pods, func(i, j int) bool {
			if pods[i].TeamName != pods[j].TeamName {
				return pods[i].TeamName < pods[j].TeamName
			}
			return pods[i].TeamID < pods[j].TeamID
		})
		groups = append(groups, RadarPeriodGroup{Period: period, Pods: pods})
	}
	sort.SliceStable(duplicates, func(i, j int) bool {
		if duplicates[i].Period != duplicates[j].Period {
			return periodLess(duplicates[i].Period, duplicates[j].Period)
		}
		return duplicates[i].TeamID < duplicates[j].TeamID
	})

	// period -> dimension -> pod means
	type periodDimension struct {
		period    string
		dimension string
	}
	means := map[periodDimension][]float64{}
	for key, dimensions := range podScores {
		for dimensionID, cell := range dimensions {
			if cell.count == 0 {
				continue
			}
			means[periodDimension{period: key.period, dimension: dimensionID}] = append(
				means[periodDimension{period: key.period, dimension: dimensionID}],
				cell.sum/float64(cell.count),
			)
		}
	}

	dimensionIDs := map[string]struct{}{}
	for key := range means {
		dimensionIDs[key.dimension] = struct{}{}
	}
	orderedDimensions := make([]string, 0, len(dimensionIDs))
	for id := range dimensionIDs {
		orderedDimensions = append(orderedDimensions, id)
	}
	sort.SliceStable(orderedDimensions, func(i, j int) bool {
		left, right := radarDimensionOrder(orderedDimensions[i]), radarDimensionOrder(orderedDimensions[j])
		if left != right {
			return left < right
		}
		return orderedDimensions[i] < orderedDimensions[j]
	})

	dimensions := make([]DimensionSummary, 0, len(orderedDimensions))
	for _, dimensionID := range orderedDimensions {
		var periodAverages []float64
		var podCount int
		for _, period := range periods {
			podMeans := means[periodDimension{period: period, dimension: dimensionID}]
			if len(podMeans) == 0 {
				continue
			}
			periodAverages = append(periodAverages, mean(podMeans))
			podCount += len(podMeans)
		}
		if len(periodAverages) == 0 {
			continue
		}
		// All periods: for each dimension, first average valid completed post-workshop
		// scores across contributing pods within each assessment period. Then average
		// those period-level results equally: every period has equal weight regardless
		// of its number of contributing pods. Exclude periods with no valid score for
		// that dimension. Never fall back to individual surveys.
		// A single selected period has one period group, so this mean is that period's
		// equal-pod average. equalPeriods changes only the reported count.
		summary := DimensionSummary{DimensionID: dimensionID, AvgScore: mean(periodAverages)}
		if equalPeriods {
			summary.ResponseCount = len(periodAverages)
		} else {
			summary.ResponseCount = podCount
		}
		dimensions = append(dimensions, summary)
	}

	return PostWorkshopRadar{
		Dimensions:         dimensions,
		Periods:            groups,
		DuplicateWorkshops: duplicates,
	}
}

func validRadarScore(score float64) bool {
	return score >= 1 && score <= 3
}

func mean(values []float64) float64 {
	var sum float64
	for _, value := range values {
		sum += value
	}
	return sum / float64(len(values))
}

func sortRadarPeriods(periods []string) {
	sort.SliceStable(periods, func(i, j int) bool {
		return periodLess(periods[i], periods[j])
	})
}

func periodLess(left, right string) bool {
	keyLeft, okLeft := AssessmentPeriodSortKey(left)
	keyRight, okRight := AssessmentPeriodSortKey(right)
	if okLeft != okRight {
		return okLeft
	}
	if okLeft && keyLeft != keyRight {
		return keyLeft < keyRight
	}
	return left < right
}

func radarDimensionOrder(dimensionID string) int {
	order := []string{
		"mission", "value", "speed", "fun", "health", "learning",
		"support", "pawns", "release", "process", "teamwork",
	}
	for index, id := range order {
		if id == dimensionID {
			return index
		}
	}
	return len(order)
}
