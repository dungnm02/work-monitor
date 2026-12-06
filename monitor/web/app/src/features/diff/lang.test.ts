import { describe, expect, it } from 'vitest';
import { langOf } from './lang';

describe('langOf', () => {
  it('maps the extensions the diff view can highlight', () => {
    expect(langOf('src/app.ts')).toBe('ts');
    expect(langOf('src/App.tsx')).toBe('tsx');
    expect(langOf('src/app.js')).toBe('js');
    expect(langOf('src/app.jsx')).toBe('jsx');
    expect(langOf('package.json')).toBe('json');
    expect(langOf('src/index.css')).toBe('css');
    expect(langOf('index.html')).toBe('xml');
    expect(langOf('docs/readme.md')).toBe('markdown');
    expect(langOf('ci.yml')).toBe('yaml');
    expect(langOf('scripts/run.sh')).toBe('bash');
    expect(langOf('types/http.d.ts')).toBe('ts');
  });

  it('ignores case in the extension and looks at the last path segment', () => {
    expect(langOf('src/APP.TSX')).toBe('tsx');
    expect(langOf('a.b/app.ts')).toBe('ts');
  });

  it('returns undefined for an unknown extension or no extension', () => {
    expect(langOf('package-lock.json.bak')).toBeUndefined();
    expect(langOf('Makefile')).toBeUndefined();
  });
});
