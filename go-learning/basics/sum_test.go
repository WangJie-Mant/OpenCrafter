package basics

import "testing"

func TestSumPositive(t *testing.T) {
	cases := []struct {
		name   string
		values []int
		want   int
	}{
		{name: "positive", values: []int{2, 3}, want: 5},
		{name: "mixed", values: []int{4, -3, 0, 6}, want: 10},
		{name: "all negative", values: []int{-2, -1}, want: 0},
		{name: "empty", values: []int{}, want: 0},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := SumPositive(tc.values); got != tc.want {
				t.Errorf("SumPositive(%v) = %d, want %d", tc.values, got, tc.want)
			}
		})
	}
}
