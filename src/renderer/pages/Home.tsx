import { useStore } from '../store';
import { HomeLegacyPage } from './HomeLegacy';
import { StageHomePage } from './HomeStage';

/**
 * Home entry: the new design keeps the character stage with in-place panels.
 * The old design restores the classic home page from ChaldLauncher 1.1.0.
 */
export function HomePage() {
  const homeStyle = useStore((s) => s.settings?.homeStyle ?? 'unified');
  if (homeStyle === 'stage') return <HomeLegacyPage />;
  return <StageHomePage enhanced />;
}
