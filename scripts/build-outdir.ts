import { existsSync } from 'fs';
import path from 'path';

const isWithin = (dir: string, parent: string) => {
    const rel = path.relative(parent, dir);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

// Why deleting `outdir` (already resolved) would take more than a previous build with it, or null when it's safe:
// the project or a folder above it, anything in the project but dist/ (the default), the home folder, or another
// project. Not a list of the project's folders to spare: one missing from it would be deleted, and some aren't in git.
export function unsafeOutdir(
    outdir: string,
    root: string,
    home: string
): string | null {
    if (isWithin(root, outdir))
        return 'it is the project folder, or a folder above it';
    if (path.relative(home, outdir) === '') return 'it is the home folder';
    if (isWithin(outdir, root) && !isWithin(outdir, path.join(root, 'dist')))
        return 'inside the project, only dist/ is for builds';
    if (['package.json', '.git'].some((f) => existsSync(path.join(outdir, f))))
        return 'it holds another project (package.json or .git)';
    return null;
}
