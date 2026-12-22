# Visual checks

The statistics visual checks use a seeded world, a fixed browser clock and reduced motion. They cover Stats at 390 and 1280 pixels, park factors at 1280 pixels and the management financial outlook at 1280 pixels in both color modes.

Run the checks from the repository root. Write the following to `.test.env`.

```text
CHECK=browser
FILE=tests/browser/stat-visuals.spec.ts
```

Then run `bash scripts/check.sh`. The launcher selects Node 24 and builds the app. Playwright writes failed comparisons and traces under `test-results/`. The expected images are in `tests/browser/stat-visuals.spec.ts-snapshots/`.

Inspect the expected, actual and difference images before accepting a change. Check typography, section gaps, control alignment, contrast and overflow. Use the same browser and font environment when comparing images. The checked images in this repository use macOS. Review images from another platform before adding that platform's baselines.

The player chart check also removes a section's grid style and checks that the layout assertion detects the change. Remove `.test.env` after the checks.

For new CSS, run `node scripts/check-style-tokens.mjs src/web/styles/stat-charts.css` to check for literal colors and spacing. Run `node scripts/check-style-tokens.mjs --self-test` to check the detector. The check allows local SVG geometry and border widths.
