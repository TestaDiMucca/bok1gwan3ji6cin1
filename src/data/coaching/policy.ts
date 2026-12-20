export const coachRecoveryPolicy = {
  // At full strength, a specialist can remove this many extra innings of cold form.
  coldInnings: 0.25,
  // At full strength, a specialist can increase positive readiness recovery by this share.
  readinessShare: 0.15,
} as const;
