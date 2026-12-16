// Simplified data barrel (extracted Dec 2026): the original Miton barrel
// also exported coding-plan and free-tier registries that are not part of
// this chunk. MODELS_SEED below is the validated seed fixture the routing
// tests consume; models.json is a dated Dec 2026 snapshot with model
// identifiers generalised to example/model-N at extraction.
import { validateSeedArray } from '../seed-guard';
import modelsData from './models.json';

export const MODELS_SEED = validateSeedArray(modelsData);
