import { z } from "zod";

const MOTION_VIEWER_LIMITS = {
  maxInputMb: { min: 1, max: 100 },
  gridResolution: { min: 256, max: 2048 },
  framesPerGrid: { min: 1, max: 16 },
  maxGrids: { min: 1, max: 4 },
} as const;

export const MOTION_VIEWER_NUMBER_FIELDS = [
  { key: "motion_viewer_max_input_mb", limits: MOTION_VIEWER_LIMITS.maxInputMb },
  { key: "motion_viewer_grid_resolution", limits: MOTION_VIEWER_LIMITS.gridResolution },
  { key: "motion_viewer_frames_per_grid", limits: MOTION_VIEWER_LIMITS.framesPerGrid },
  { key: "motion_viewer_max_grids", limits: MOTION_VIEWER_LIMITS.maxGrids },
] as const;

const boundedInteger = ({ min, max }: { min: number; max: number }) => z.number().int().min(min).max(max);

export const motionViewerConfigSchema = z.strictObject({
  motion_viewer_max_input_mb: boundedInteger(MOTION_VIEWER_LIMITS.maxInputMb).nullable(),
  motion_viewer_gif_mode: z.enum(["individual", "grid"]),
  motion_viewer_grid_resolution: boundedInteger(MOTION_VIEWER_LIMITS.gridResolution),
  motion_viewer_frames_per_grid: boundedInteger(MOTION_VIEWER_LIMITS.framesPerGrid),
  motion_viewer_max_grids: boundedInteger(MOTION_VIEWER_LIMITS.maxGrids),
});

export function getMotionViewerFilePolicy() {
  const configured = process.env.MAX_GIF_SIZE_MB?.trim();
  if (!configured) return { maxMb: 50, defaultMb: DEFAULT_MOTION_VIEWER_SETTINGS.maxInputMb };
  const size = Number(configured);
  const maxMb = Number.isSafeInteger(size) ? Math.max(0, Math.min(size, MOTION_VIEWER_LIMITS.maxInputMb.max)) : 0;
  return { maxMb, defaultMb: maxMb };
}

export function effectiveMotionViewerFileLimit(serverMb: number | null): number {
  const { maxMb, defaultMb } = getMotionViewerFilePolicy();
  return Math.min(serverMb ?? defaultMb, maxMb);
}

export const motionViewerEditSchema = motionViewerConfigSchema.extend({
  motion_viewer_max_input_mb: motionViewerConfigSchema.shape.motion_viewer_max_input_mb.refine(
    (value) => value === null || value <= getMotionViewerFilePolicy().maxMb,
  ),
});

export function readMotionViewerSettings(config: z.infer<typeof motionViewerConfigSchema>) {
  return {
    maxInputMb: effectiveMotionViewerFileLimit(config.motion_viewer_max_input_mb),
    gifMode: config.motion_viewer_gif_mode,
    gridResolution: config.motion_viewer_grid_resolution,
    framesPerGrid: config.motion_viewer_frames_per_grid,
    maxGrids: config.motion_viewer_max_grids,
  };
}

export type MotionViewerSettings = ReturnType<typeof readMotionViewerSettings>;

export const DEFAULT_MOTION_VIEWER_SETTINGS: MotionViewerSettings = {
  maxInputMb: 25,
  gifMode: "individual",
  gridResolution: 1280,
  framesPerGrid: 9,
  maxGrids: 2,
};
