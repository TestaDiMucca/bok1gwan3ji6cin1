export const allowEngineFour = `
  ALTER TABLE seasons RENAME COLUMN engine TO legacy_engine;
  ALTER TABLE seasons ADD COLUMN engine INTEGER NOT NULL DEFAULT 1 CHECK (engine IN (1, 2, 3, 4));
  UPDATE seasons SET engine = legacy_engine;
  ALTER TABLE seasons DROP COLUMN legacy_engine;
`;
