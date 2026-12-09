// What a station's `process_job_create` carries: the process it runs and the files it reads.

import type { PROCESSING_MODE } from '../spec/protocol';

/** The process type each station step runs as: a value the spec lists, or an agreed extension. */
export const PROCESS_TYPE: Record<string, string> = {
  edging: 'trimming',
  mounting: 'mounting',
  inspecting: 'qc_inspection',
};

/** One input file of a job, as a machine reads it from the share. */
export interface Artifact {
  artifact_id: string;
  file_path: string;
  sha256: string;
  content_type: string;
  size_bytes: number;
  product_id: string;
}

export interface Recipe {
  recipe_id: string | null;
  recipe_version: string | null;
  artifacts: Artifact[];
  process_parameters: Record<string, unknown>;
}

export interface Unit {
  product_id: string;
  work_order_id: string;
  carrier_id: string | null;
  nest_id: string;
  process_parameters?: Record<string, unknown>;
}

/** What `process_job_create` carries beyond its envelope and `command_id`. */
export interface JobBody {
  process_job_id: string;
  process_type: string;
  recipe: Recipe;
  processing_mode: typeof PROCESSING_MODE[keyof typeof PROCESSING_MODE];
  units: Unit[];
}
