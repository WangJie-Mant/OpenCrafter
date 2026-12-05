package basics

// SumPositive returns the sum of the positive numbers in values.
func SumPositive(values []int) int {
	total := 0
	for _, value := range values {
		// TODO: Add value only when it is positive.
		total += value
	}
	return total
}
