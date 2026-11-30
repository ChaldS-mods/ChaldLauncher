/** Классификация завершения игрового процесса. Чистое ручное закрытие — не краш. */
export interface GameExitClassification {
  crashed: boolean;
  manual: boolean;
}

/**
 * @param expectedStop true if stop was requested by the launcher's Stop button
 * @param code process exit code (null means terminated by a signal)
 * @param sig signal name (null for a normal exit)
 */
export function classifyGameExit(expectedStop: boolean, code: number | null, sig: string | null): GameExitClassification {
  const manual = !expectedStop && code === 0 && sig === null;
  const crashed = expectedStop ? false : (code !== null && code !== 0) || sig !== null;
  return { crashed, manual };
}
