import { useStore } from '../store';
import { StageHomePage } from './HomeStage';

/**
 * Home entry: the stage stays the main screen. In the new design its tiles and the
 * play dock expand into in-place panels, so common actions do not force a tab switch.
 */
export function HomePage() {
  const homeStyle = useStore((s) => s.settings?.homeStyle ?? 'unified');
  return <StageHomePage enhanced={homeStyle !== 'stage'} />;
}
