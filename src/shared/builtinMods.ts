/** Mods shipped by ChaldLauncher itself and installed automatically with a compatible instance. */
export interface BuiltinModSpec {
  id: string;
  file: string;
  mcVersion: string;
  loader: string;
  minLoaderVersion: string;
  url: string;
  sha1: string;
  sha256: string;
  size: number;
}

export const BUILTIN_MODS: readonly BuiltinModSpec[] = [
  {
    id: 'chaldhud',
    file: 'chaldhud-1.3.0.jar',
    mcVersion: '1.21.1',
    loader: 'neoforge',
    minLoaderVersion: '21.1.233',
    url: 'https://github.com/ChaldS-mods/ChaldLauncher/releases/download/v1.1.3/chaldhud-1.3.0.jar',
    sha1: 'fe987cf016f1599f464d3f73ab0ac436eccba2c9',
    sha256: '0208cc664e6d01bcd43f73d3dda7ba1d8cb6bd569735123f4dc1d8c372894045',
    size: 108181,
  },
];

function numeric(part: string): number | null {
  return /^\d+$/.test(part) ? Number(part) : null;
}

/** Same segment-wise order as the Rust installer uses for loader versions. */
export function compareVersions(a: string, b: string): number {
  const parts = (value: string) => value.split(/[.-]/);
  const left = parts(a);
  const right = parts(b);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const x = left[i];
    const y = right[i];
    if (x === undefined) return y !== undefined && numeric(y) !== null ? -1 : 1;
    if (y === undefined) return numeric(x) !== null ? 1 : -1;
    const nx = numeric(x);
    const ny = numeric(y);
    if (nx !== null && ny !== null && nx !== ny) return nx > ny ? 1 : -1;
    if (nx !== null && ny === null) return 1;
    if (nx === null && ny !== null) return -1;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

export function builtinModsFor(
  mcVersion: string,
  loaderType: string,
  loaderVersion: string | null | undefined,
): BuiltinModSpec[] {
  return BUILTIN_MODS.filter(
    (mod) =>
      mod.mcVersion === mcVersion &&
      mod.loader === loaderType &&
      compareVersions(loaderVersion ?? '', mod.minLoaderVersion) >= 0,
  );
}
