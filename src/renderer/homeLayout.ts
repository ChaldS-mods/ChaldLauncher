/** The immersive stage home is the only design that hides the app sidebar and removes page padding. */
export function isStageHome(
  page: string,
  pluginPageId: string | null,
  homeStyle: 'unified' | 'stage' | undefined,
): boolean {
  return page === 'home' && !pluginPageId && homeStyle !== 'stage';
}
