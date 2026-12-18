/** The immersive stage home is the only design that removes page padding. */
export function isStageHome(
  page: string,
  pluginPageId: string | null,
  homeStyle: 'unified' | 'stage' | undefined,
): boolean {
  return page === 'home' && !pluginPageId && homeStyle !== 'stage';
}

/** The new design hides the app sidebar everywhere; the old 1.1.0 design keeps the classic sidebar. */
export function isNewDesign(homeStyle: 'unified' | 'stage' | undefined): boolean {
  return homeStyle !== 'stage';
}
