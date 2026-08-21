import { describe, it, expect } from 'vitest';
import { withConnectionLimit, DEFAULT_CONNECTION_LIMIT } from './prisma.service';

describe('withConnectionLimit', () => {
  it('pose la limite par défaut quand l’URL n’en porte pas', () => {
    const url = withConnectionLimit('postgresql://user:pass@hote:5432/base');

    expect(url).toContain(`connection_limit=${DEFAULT_CONNECTION_LIMIT}`);
  });

  it('respecte une limite déjà présente', () => {
    // Une valeur explicite est la volonté de l'exploitant, y compris pour dépasser le défaut.
    const url = withConnectionLimit('postgresql://user:pass@hote:5432/base?connection_limit=20');

    expect(url).toContain('connection_limit=20');
    expect(url).not.toContain(`connection_limit=${DEFAULT_CONNECTION_LIMIT}`);
  });

  it('conserve les autres paramètres', () => {
    const url = withConnectionLimit(
      'postgresql://user:pass@hote:6543/base?pgbouncer=true&schema=public',
    );

    expect(url).toContain('pgbouncer=true');
    expect(url).toContain('schema=public');
    expect(url).toContain(`connection_limit=${DEFAULT_CONNECTION_LIMIT}`);
  });

  it('laisse passer une URL non analysable plutôt que d’empêcher le démarrage', () => {
    expect(withConnectionLimit('pas-une-url')).toBe('pas-une-url');
  });

  it('tolère une URL absente', () => {
    expect(withConnectionLimit(undefined)).toBeUndefined();
  });
});
