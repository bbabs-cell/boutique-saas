import { describe, it, expect, beforeEach, vi } from 'vitest';
import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtStrategy, JwtPayload } from './jwt.strategy';

const PAYLOAD: JwtPayload = {
  sub: 'user-1',
  email: 'caissier@boutique-demo.ml',
  role: 'CAISSIER',
  tenantId: 'tenant-1',
};

function buildStrategy(findUnique: ReturnType<typeof vi.fn>) {
  const config = { getOrThrow: () => 'un-secret-de-test-suffisamment-long' } as unknown as ConfigService;
  const prisma = { user: { findUnique } } as any;
  return new JwtStrategy(config, prisma);
}

describe('JwtStrategy', () => {
  let findUnique: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    findUnique = vi.fn();
  });

  it('accepte un utilisateur actif', async () => {
    findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'caissier@boutique-demo.ml',
      role: 'CAISSIER',
      active: true,
      tenantId: 'tenant-1',
    });

    await expect(buildStrategy(findUnique).validate(PAYLOAD)).resolves.toEqual({
      userId: 'user-1',
      email: 'caissier@boutique-demo.ml',
      role: 'CAISSIER',
      tenantId: 'tenant-1',
    });
  });

  it('refuse un utilisateur désactivé, même avec un token encore valide', async () => {
    findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'caissier@boutique-demo.ml',
      role: 'CAISSIER',
      active: false,
      tenantId: 'tenant-1',
    });

    await expect(buildStrategy(findUnique).validate(PAYLOAD)).rejects.toThrow(UnauthorizedException);
  });

  it('refuse un utilisateur supprimé entre-temps', async () => {
    findUnique.mockResolvedValue(null);

    await expect(buildStrategy(findUnique).validate(PAYLOAD)).rejects.toThrow(UnauthorizedException);
  });

  it('retient le rôle de la base et non celui du token', async () => {
    findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'caissier@boutique-demo.ml',
      role: 'CAISSIER',
      active: true,
      tenantId: 'tenant-1',
    });

    // Un token forgé — ou simplement émis avant une rétrogradation — annonce ADMIN.
    const result = await buildStrategy(findUnique).validate({ ...PAYLOAD, role: 'ADMIN' });

    expect(result.role).toBe('CAISSIER');
  });

  it('retient le tenant de la base et non celui du token', async () => {
    findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'caissier@boutique-demo.ml',
      role: 'CAISSIER',
      active: true,
      tenantId: 'tenant-1',
    });

    const result = await buildStrategy(findUnique).validate({ ...PAYLOAD, tenantId: 'tenant-victime' });

    expect(result.tenantId).toBe('tenant-1');
  });

  describe('cache court', () => {
    const ACTIF = {
      id: 'user-1',
      email: 'caissier@boutique-demo.ml',
      role: 'CAISSIER',
      active: true,
      tenantId: 'tenant-1',
    };

    it('ne relit pas la base pour des appels rapprochés', async () => {
      findUnique.mockResolvedValue(ACTIF);
      const strategy = buildStrategy(findUnique);

      await strategy.validate(PAYLOAD);
      await strategy.validate(PAYLOAD);
      await strategy.validate(PAYLOAD);

      // Un chargement de page déclenche plusieurs appels d'API : ils partagent une lecture.
      expect(findUnique).toHaveBeenCalledTimes(1);
    });

    it('relit la base une fois le délai écoulé', async () => {
      vi.useFakeTimers();
      try {
        findUnique.mockResolvedValue(ACTIF);
        const strategy = buildStrategy(findUnique);

        await strategy.validate(PAYLOAD);
        vi.advanceTimersByTime(6_000);
        await strategy.validate(PAYLOAD);

        expect(findUnique).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it('refuse un compte désactivé dès que la base est relue', async () => {
      vi.useFakeTimers();
      try {
        findUnique.mockResolvedValue(ACTIF);
        const strategy = buildStrategy(findUnique);
        await strategy.validate(PAYLOAD);

        findUnique.mockResolvedValue({ ...ACTIF, active: false });
        vi.advanceTimersByTime(6_000);

        await expect(strategy.validate(PAYLOAD)).rejects.toThrow(UnauthorizedException);
      } finally {
        vi.useRealTimers();
      }
    });

    it('ne mélange pas deux utilisateurs', async () => {
      const strategy = buildStrategy(findUnique);
      findUnique.mockResolvedValue(ACTIF);
      await strategy.validate(PAYLOAD);

      findUnique.mockResolvedValue({ ...ACTIF, id: 'user-2', tenantId: 'tenant-2' });
      const autre = await strategy.validate({ ...PAYLOAD, sub: 'user-2' });

      expect(autre.tenantId).toBe('tenant-2');
      expect(findUnique).toHaveBeenCalledTimes(2);
    });
  });

  it("relit l'utilisateur par sa clé primaire à chaque requête", async () => {
    findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'caissier@boutique-demo.ml',
      role: 'CAISSIER',
      active: true,
      tenantId: 'tenant-1',
    });

    await buildStrategy(findUnique).validate(PAYLOAD);

    expect(findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'user-1' } }),
    );
  });
});
