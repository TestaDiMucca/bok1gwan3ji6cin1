export const tradeSeasonSchema = `
  ALTER TABLE farm_decision_state ADD COLUMN last_merit_game_count INTEGER;
  CREATE TABLE farm_performance_observations (
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    sample INTEGER NOT NULL CHECK(sample>0),
    signal REAL NOT NULL,
    PRIMARY KEY(team_id,player_id,season_id)
  ) STRICT;
  ALTER TABLE farm_move_receipts ADD COLUMN organization_game_count INTEGER;
  CREATE TABLE contract_season_units (
    contract_id TEXT NOT NULL REFERENCES player_contracts(id) ON DELETE CASCADE,
    club_season_ordinal INTEGER NOT NULL,
    root_contract_id TEXT NOT NULL REFERENCES player_contracts(id),
    unit_index INTEGER NOT NULL CHECK(unit_index>=0),
    PRIMARY KEY(contract_id,club_season_ordinal),
    UNIQUE(contract_id,unit_index)
  ) STRICT;
  CREATE TABLE contract_unit_credits (
    root_contract_id TEXT NOT NULL REFERENCES player_contracts(id),
    unit_index INTEGER NOT NULL,
    contract_id TEXT NOT NULL REFERENCES player_contracts(id),
    season_id TEXT NOT NULL REFERENCES seasons(id),
    shared_season TEXT,
    PRIMARY KEY(root_contract_id,unit_index),
    UNIQUE(root_contract_id,shared_season)
  ) STRICT;
  CREATE TABLE contract_credit_aliases (
    root_contract_id TEXT NOT NULL,
    unit_index INTEGER NOT NULL,
    season_id TEXT NOT NULL REFERENCES seasons(id),
    PRIMARY KEY(root_contract_id,unit_index,season_id),
    UNIQUE(root_contract_id,season_id),
    FOREIGN KEY(root_contract_id,unit_index) REFERENCES contract_unit_credits(root_contract_id,unit_index) ON DELETE CASCADE
  ) STRICT;
  CREATE VIEW contract_credit_periods AS
    SELECT root_contract_id,unit_index,season_id FROM contract_unit_credits
    UNION ALL SELECT root_contract_id,unit_index,season_id FROM contract_credit_aliases;
  CREATE VIEW contract_calendar_seasons AS
    SELECT id, CASE WHEN scheduling_mode='monthly' AND opening_date IS NOT NULL
      THEN 'month/'||substr(opening_date,1,7)
      WHEN scheduling_mode='real-time' AND opening_date IS NOT NULL
      THEN 'year/'||substr(opening_date,1,4)
      ELSE 'sequence/'||number END AS shared_season,
      CASE WHEN scheduling_mode='constant' OR opening_date IS NULL THEN 'sequence'
        ELSE 'calendar' END AS period_domain,
      CASE WHEN scheduling_mode='monthly' AND opening_date IS NOT NULL
        THEN cast(substr(opening_date,1,4) AS INTEGER)*12+cast(substr(opening_date,6,2) AS INTEGER)-1
        WHEN scheduling_mode='real-time' AND opening_date IS NOT NULL
        THEN cast(substr(opening_date,1,4) AS INTEGER)*12 ELSE number END AS period_start,
      CASE WHEN scheduling_mode='monthly' AND opening_date IS NOT NULL
        THEN cast(substr(opening_date,1,4) AS INTEGER)*12+cast(substr(opening_date,6,2) AS INTEGER)
        WHEN scheduling_mode='real-time' AND opening_date IS NOT NULL
        THEN (cast(substr(opening_date,1,4) AS INTEGER)+1)*12 ELSE number+1 END AS period_end
    FROM seasons;
  CREATE TABLE contract_transfer_salary (
    contract_id TEXT NOT NULL REFERENCES player_contracts(id) ON DELETE CASCADE,
    club_season_ordinal INTEGER NOT NULL,
    salary INTEGER NOT NULL CHECK(salary>0),
    credited_season_id TEXT REFERENCES seasons(id),
    PRIMARY KEY(contract_id,club_season_ordinal)
  ) STRICT;
  WITH RECURSIVE roots(id,root) AS (
    SELECT c.id,c.id FROM player_contracts c
    WHERE NOT EXISTS(SELECT 1 FROM trade_contract_segments t WHERE t.new_contract_id=c.id)
    UNION ALL
    SELECT t.new_contract_id,r.root FROM roots r JOIN trade_contract_segments t ON t.prior_contract_id=r.id
  ), numbers(n) AS (VALUES(0),(1),(2),(3),(4))
  INSERT INTO contract_season_units
  SELECT c.id,c.start_club_season_ordinal+n,r.root,root.seasons-c.seasons+n
  FROM roots r JOIN player_contracts c ON c.id=r.id JOIN player_contracts root ON root.id=r.root
  CROSS JOIN numbers WHERE n<c.seasons;
  INSERT OR IGNORE INTO contract_unit_credits
  SELECT u.root_contract_id,u.unit_index,u.contract_id,x.season_id,s.shared_season
  FROM contract_season_credits x JOIN contract_season_units u
    ON u.contract_id=x.contract_id AND u.club_season_ordinal=x.club_season_ordinal
  JOIN contract_calendar_seasons s ON s.id=x.season_id ORDER BY x.club_season_ordinal;
  CREATE TRIGGER initial_contract_units AFTER INSERT ON player_contracts BEGIN
    INSERT INTO contract_season_units
    SELECT NEW.id,NEW.start_club_season_ordinal+n,NEW.id,n
    FROM (SELECT 0 AS n UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4)
    WHERE n<NEW.seasons;
  END;
  CREATE TABLE in_season_trade_checks (
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    game_count INTEGER NOT NULL,
    checked_at INTEGER NOT NULL,
    PRIMARY KEY(team_id,season_id)
  ) STRICT;
`;
