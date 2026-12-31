import { describe, expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { unsafeOutdir } from '../../scripts/build-outdir';

const root = path.resolve('/work/cardsearcher');
const home = path.resolve('/home/me');
const check = (dir: string) => unsafeOutdir(path.resolve(dir), root, home);

describe('unsafeOutdir', () => {
    test('dist/ in the project, or anywhere outside it, is fine', () => {
        expect(check('/work/cardsearcher/dist')).toBeNull();
        expect(check('/work/cardsearcher/dist/web')).toBeNull();
        expect(check('/work/site')).toBeNull();
        expect(check('/home/me/builds/cardsearcher')).toBeNull();
    });

    test('the project, or a folder above it, is refused', () => {
        for (const dir of ['/work/cardsearcher', '/work', '/'])
            expect(check(dir)).toContain('project folder');
    });

    test('the home folder is refused', () => {
        expect(check('/home/me')).toContain('home folder');
    });

    test('anything else in the project is refused, whatever it is', () => {
        for (const dir of [
            'src',
            'src/components',
            'docs',
            'investigations',
            'data',
            '.git',
            'dist-old', // only starts like dist/
            'some-new-folder'
        ])
            expect(check(`/work/cardsearcher/${dir}`)).toContain('dist/');
    });

    test('a folder holding another project is refused', () => {
        const dir = mkdtempSync(path.join(tmpdir(), 'outdir-'));
        try {
            expect(unsafeOutdir(dir, root, home)).toBeNull();
            writeFileSync(path.join(dir, 'package.json'), '{}');
            expect(unsafeOutdir(dir, root, home)).toContain('another project');
            rmSync(path.join(dir, 'package.json'));
            mkdirSync(path.join(dir, '.git'));
            expect(unsafeOutdir(dir, root, home)).toContain('another project');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
