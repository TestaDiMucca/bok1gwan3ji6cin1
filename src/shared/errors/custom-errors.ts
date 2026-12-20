import type { WorldMapErrorPreview } from '#models/world-map';

/** Carries an HTTP status for management routes and their error responses. */
export class ManagementError extends Error {
  readonly statusCode: number;
  readonly fields?: Record<string, string>;

  constructor(statusCode: number, message: string, fields?: Record<string, string>) {
    super(message);
    this.statusCode = statusCode;
    this.fields = fields;
  }
}

/** Adds a map preview to management validation errors returned to the editor. */
export class WorldMapValidationError extends ManagementError {
  readonly preview: WorldMapErrorPreview;

  constructor(message: string, preview: WorldMapErrorPreview) {
    super(400, message);
    this.preview = preview;
  }
}

/** Reports invalid or unsupported SVG artwork for upload feedback. */
export class ArtworkFormatError extends Error {}

/** Signals that a roster cannot provide an available starter or lineup. */
export class StartingCardUnavailable extends Error {}

/** Identifies a persisted game checkpoint that does not match replay state. */
export class CheckpointMismatchError extends Error {
  readonly gameId: string;

  constructor(gameId: string) {
    super(`Checkpoint mismatch for ${gameId}.`);
    this.gameId = gameId;
  }
}

/** Carries a land-path parsing error and optional location for map feedback. */
export class LandPathError extends Error {
  readonly location?: { x: number; y: number; width: number; height: number };

  constructor(message: string, location?: { x: number; y: number; width: number; height: number }) {
    super(message);
    this.location = location;
  }
}

/** Carries a failed management API response for handling by the browser UI. */
export class ManagementRequestError extends Error {
  readonly details: unknown;

  constructor(message: string, details: unknown) {
    super(message);
    this.details = details;
  }
}
