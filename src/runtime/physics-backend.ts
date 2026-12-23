import RAPIER from '@dimforge/rapier3d-compat';

/** Loaded on demand by scenes that use physics. */
export async function ready(): Promise<any> {
  await RAPIER.init();
  return RAPIER;
}
