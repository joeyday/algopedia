// What a write may be, and how much of it one editor may do: kept apart from the
// server's policy (which reads the environment) so the forms' checks can run anywhere.
export const LIMITS = {
  editsPer10Min: 60,
  newAlgsPerHour: 120,
  bodyMaxChars: 50_000,
  summaryMaxChars: 200
}
