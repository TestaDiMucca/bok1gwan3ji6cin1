# Player cohesion

The team page shows a compact estimate of cohesion for the current ordinary roster. Management shows the individual components and the front-office preference. Farm clubs do not use cohesion.

The estimate uses shared interests, Hothead, Jealousy and leadership. Recent performance uses the same role references as the pregame review. The calculation and limits are in [cohesion policy](../src/data/cohesion/policy.ts).

Games save individual fit and the recovery limit when the game is prepared. The postgame review applies the fit to cold-form recovery for participants. Leadership continues to use the existing recovery rule.

Cohesion-focused offices use the estimate when they rank candidates and renewals. The market saves the fit with its round snapshot. Legal eligibility, salary and guarantees retain their existing rules.

## Balance comparison

Run `npm run cohesion:balance -- 2025 4117` with Node 24. The command creates isolated short seasons for each seed. It compares cohesion off, market only and gameplay only. Each run includes one market round. The output includes team results, cold-form observations, roster quality and turnover. The mean cold duration is the remaining duration in recorded postgame reviews.
