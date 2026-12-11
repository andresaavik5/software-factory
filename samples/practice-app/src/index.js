// Practice intake app: a tiny leave planner with deliberate gaps for the onboarding exercise.
export const days = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
