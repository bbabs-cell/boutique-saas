import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

/**
 * Nombre de connexions que l'application s'autorise par défaut.
 *
 * Sans consigne, Prisma dimensionne son pool sur le nombre de cœurs (`cpus × 2 + 1`), en
 * supposant une base dédiée. L'hypothèse tombe dès qu'on est derrière un pooler partagé :
 * Supabase en mode session n'offre que 15 places au total, et une seule instance applicative
 * peut les prendre toutes — ne laissant plus rien aux migrations, qui échouent alors sur
 * `FATAL: (EMAXCONNSESSION) max clients reached in session mode`.
 *
 * Cinq connexions suffisent largement à une caisse : les requêtes y sont courtes et le nombre
 * d'utilisateurs simultanés se compte sur les doigts d'une main. La valeur reste ajustable par
 * l'URL, qui fait toujours foi.
 */
const DEFAULT_CONNECTION_LIMIT = 5;

/**
 * Applique la limite par défaut si l'URL n'en porte pas déjà une.
 *
 * Une URL explicite n'est jamais réécrite : `?connection_limit=20` dans la configuration reste
 * la volonté de l'exploitant, y compris pour dépasser cette valeur.
 */
export function withConnectionLimit(rawUrl: string | undefined): string | undefined {
  if (!rawUrl) return rawUrl;

  try {
    const url = new URL(rawUrl);
    if (!url.searchParams.has('connection_limit')) {
      url.searchParams.set('connection_limit', String(DEFAULT_CONNECTION_LIMIT));
    }
    return url.toString();
  } catch {
    // URL non analysable : on la laisse telle quelle plutôt que d'empêcher le démarrage.
    // Prisma produira de toute façon un message plus clair que le nôtre.
    return rawUrl;
  }
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    const url = withConnectionLimit(process.env.DATABASE_URL);
    super(url ? { datasources: { db: { url } } } : undefined);
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}

export { DEFAULT_CONNECTION_LIMIT };
