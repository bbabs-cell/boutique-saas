import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { AuthenticatedUser } from '../common/decorators/current-user.decorator';

export interface JwtPayload {
  sub: string;
  email: string;
  role: 'ADMIN' | 'MANAGER' | 'CAISSIER' | 'MAGASINIER';
  tenantId: string;
}

/**
 * Durée pendant laquelle l'état d'un utilisateur est réutilisé sans relire la base.
 *
 * Compromis assumé : sans ce cache, chaque requête authentifiée coûte une requête SQL de plus.
 * C'est mesurable quand la base est derrière un pooler à faible nombre de places — le cas du
 * déploiement actuel — où cela devient le premier facteur de saturation. Un chargement de page
 * déclenche plusieurs appels d'API : ils partagent désormais une seule lecture.
 *
 * Cinq secondes gardent l'essentiel de la garantie recherchée : désactiver un employé prend
 * effet quasi immédiatement, au lieu d'attendre l'expiration du jeton (sept jours par défaut).
 */
const USER_CACHE_TTL_MS = 5_000;

interface CachedUser {
  user: AuthenticatedUser;
  expiresAt: number;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  // Cache par processus : une instance redémarrée repart d'une base fraîche, et plusieurs
  // instances ne se contredisent que pendant la durée du TTL.
  private readonly cache = new Map<string, CachedUser>();

  constructor(
    config: ConfigService,
    private prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      // `getOrThrow` et non `get(..., defaut)` : sans JWT_SECRET, l'application doit refuser de
      // démarrer plutôt que signer les tokens avec une valeur de repli connue de tous. La
      // présence de la variable est déjà vérifiée au démarrage (voir common/env.validation.ts) ;
      // c'est ici la seconde barrière.
      secretOrKey: config.getOrThrow<string>('JWT_SECRET'),
    });
  }

  /**
   * Le contenu du token ne fait pas foi : l'utilisateur est relu en base, au plus une fois
   * toutes les USER_CACHE_TTL_MS. Sans cette relecture, un employé désactivé ou rétrogradé
   * garderait ses droits jusqu'à l'expiration de son token (sept jours par défaut) —
   * désactiver un compte n'aurait alors aucun effet perceptible.
   */
  async validate(payload: JwtPayload): Promise<AuthenticatedUser> {
    const cached = this.cache.get(payload.sub);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.user;
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, email: true, role: true, active: true, tenantId: true },
    });

    if (!user || !user.active) {
      // Un compte devenu invalide sort du cache immédiatement : le prochain appel relira la
      // base plutôt que de se voir refuser sur une entrée périmée.
      this.cache.delete(payload.sub);
      throw new UnauthorizedException('Ce compte est désactivé ou n’existe plus.');
    }

    // Rôle et tenant proviennent de la base, pas du token : une rétrogradation prend effet
    // immédiatement, sans attendre que l'utilisateur se reconnecte.
    const authenticated: AuthenticatedUser = {
      userId: user.id,
      email: user.email,
      role: user.role,
      tenantId: user.tenantId,
    };

    this.cache.set(payload.sub, { user: authenticated, expiresAt: Date.now() + USER_CACHE_TTL_MS });
    this.pruneExpired();

    return authenticated;
  }

  /**
   * Évite que le cache ne grossisse indéfiniment sur une instance de longue durée : sans cela,
   * chaque utilisateur ayant appelé l'API une fois y resterait pour toujours.
   */
  private pruneExpired(): void {
    const now = Date.now();
    for (const [userId, entry] of this.cache) {
      if (entry.expiresAt <= now) {
        this.cache.delete(userId);
      }
    }
  }
}
