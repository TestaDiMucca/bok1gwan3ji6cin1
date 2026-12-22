# Public statistics

## Park factors

Regular-season finals provide the evidence. Each shared game contributes once to each participating league season. Both clubs contribute results. The frozen park ID and revision identify the venue. Games without that evidence do not contribute to park estimates.

Runs, hits, home runs, doubles and triples use plate appearances as opportunities. OBP uses AB + BB + HBP + SF. SLG uses AB. Each estimate compares the park with the rest of the league in the same season. Club offense and opposition rates from other parks adjust the expected count when available. The estimate adds 40 games of neutral evidence to the observed and expected counts. The calculation then sets the opportunity-weighted league average to 100. A missing denominator produces no estimate. Fewer than 40 games makes an estimate provisional.

The park history combines normalized season and revision estimates using their opportunities. Backfill reads retained finals in batches. Missing frozen evidence remains unknown.

## OPS+

OPS+ is 100 × (OBP / expected OBP + SLG / expected SLG − 1). Expected rates use the league season and the park's separate OBP and SLG factors. Each player contributes their actual opportunities at each park, including away games. Career values combine counts and expected exposure across seasons and leagues. Missing player exposure makes the value unavailable. A small sample or incomplete league park history makes the value provisional.

## ERA+

ERA+ is 100 times expected earned runs divided by actual earned runs. Expected runs use the league-season earned-run rate per out, adjusted by the park's run factor for each recorded pitching appearance. A value of 100 is average and higher is better. Career values combine expected and actual runs across seasons and leagues. Missing evidence and zero earned runs produce an unavailable value. Small park samples make the estimate provisional.

## Public WAR

Public WAR v1 uses regular-season league baselines. It uses 10 runs per win and replacement credit of 20 runs per 600 PA or 180 IP. These values are independent of private scouting and contract decisions.

Batting run weights are 0.47 for singles, 0.78 for doubles, 1.09 for triples, 1.40 for home runs, 0.33 for walks and hit batters, and −0.27 for other plate appearances. Stolen bases add 0.20 runs and caught stealing subtracts 0.40 runs. The league batting rate sets the baseline.

Pitching uses 13 per home run, 3 per walk or hit batter, and −2 per strikeout. The difference from the league rate is divided by nine before adding replacement credit.

Fielding uses 0.48 runs per out above average after 30 recorded opportunities. Uncovered errors use a 0.75-run weight and a 100-chance prior against the league position rate. Covered chances and errors are excluded from that estimate.

Position runs per 162 games are C +12.5, SS +7.5, 2B/3B/CF +2.5, LF/RF −7.5, 1B −12.5 and DH −17.5. Defensive outs and DH appearances determine the share. Pitching outs do not count as position-player defense. Batting and pitching contributions are separate for two-way players.

Missing components leave total WAR unavailable. Career totals sum compatible regular-season components. Farm and postseason WAR are outside this release.
