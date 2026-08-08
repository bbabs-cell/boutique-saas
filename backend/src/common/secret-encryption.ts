import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'crypto';

/**
 * Chiffrement des secrets applicatifs stockés en base — aujourd'hui le secret TOTP du 2FA.
 *
 * Pourquoi : stocké en clair, ce secret est le second facteur lui-même. Une fuite de la base
 * livrerait donc les mots de passe (hachés, mais attaquables) ET le 2FA censé les protéger,
 * dans le même fichier. Le chiffrer déplace le secret hors de la base : un dump ne suffit plus.
 *
 * AES-256-GCM : chiffre et authentifie en une passe, donc un enregistrement altéré est détecté
 * au déchiffrement au lieu de produire silencieusement un mauvais secret.
 */

const ALGORITHM = 'aes-256-gcm';
const KEY_LENGTH = 32;
const IV_LENGTH = 12; // 96 bits, taille recommandée pour GCM
const ENVELOPE_PREFIX = 'v1';

/**
 * Clés candidates, la première servant à chiffrer.
 *
 * TWO_FACTOR_ENCRYPTION_KEY d'abord si elle existe, sinon une clé dérivée de JWT_SECRET par
 * HKDF. Les deux sont renvoyées quand les deux sont disponibles, parce que le déchiffrement
 * doit accepter une valeur écrite avant que la clé dédiée n'existe : c'est exactement ce qui
 * arrive quand on suit la recommandation d'ajouter TWO_FACTOR_ENCRYPTION_KEY après coup. Sans
 * ce repli, tous les utilisateurs ayant déjà activé le 2FA se retrouveraient enfermés dehors.
 *
 * L'inverse n'est volontairement pas rattrapé : une valeur écrite avec la clé dédiée n'est
 * plus lisible si on la retire. C'est le comportement attendu d'une clé de chiffrement.
 *
 * Non mises en cache : les tests changent l'environnement entre deux cas, et le coût d'un
 * HKDF est négligeable devant celui d'une vérification TOTP.
 */
function encryptionKeys(): Buffer[] {
  const keys: Buffer[] = [];

  const dedicated = process.env.TWO_FACTOR_ENCRYPTION_KEY;
  if (dedicated) {
    keys.push(Buffer.from(hkdfSync('sha256', dedicated, '', 'boutikpro:2fa', KEY_LENGTH)));
  }

  const jwtSecret = process.env.JWT_SECRET;
  if (jwtSecret) {
    keys.push(Buffer.from(hkdfSync('sha256', jwtSecret, '', 'boutikpro:2fa', KEY_LENGTH)));
  }

  if (keys.length === 0) {
    throw new Error(
      'Impossible de chiffrer les secrets : ni TWO_FACTOR_ENCRYPTION_KEY ni JWT_SECRET ne sont définis.',
    );
  }
  return keys;
}

/** Chiffre une valeur. Le résultat porte son préfixe de version, ce qui rend le format évolutif. */
export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(IV_LENGTH);
  // Toujours la première clé : une réécriture fait donc migrer la valeur vers la clé dédiée.
  const cipher = createCipheriv(ALGORITHM, encryptionKeys()[0], iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return [
    ENVELOPE_PREFIX,
    iv.toString('base64'),
    authTag.toString('base64'),
    ciphertext.toString('base64'),
  ].join(':');
}

/**
 * Déchiffre une valeur produite par `encryptSecret`.
 *
 * Une valeur sans enveloppe est rendue telle quelle : ce sont les secrets enregistrés en clair
 * avant l'introduction du chiffrement. Ils restent donc utilisables, et sont automatiquement
 * remplacés par une version chiffrée à la prochaine écriture — pas de migration de données à
 * orchestrer, pas d'utilisateur enfermé dehors le jour du déploiement.
 */
export function decryptSecret(stored: string): string {
  if (!isEncrypted(stored)) {
    return stored;
  }

  const [, ivPart, tagPart, dataPart] = stored.split(':');

  // Chaque clé candidate est essayée. GCM authentifie le chiffré, donc une mauvaise clé lève
  // au lieu de rendre silencieusement une valeur fausse : essayer sans risque est possible.
  let lastError: unknown;
  for (const key of encryptionKeys()) {
    try {
      const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(ivPart, 'base64'));
      decipher.setAuthTag(Buffer.from(tagPart, 'base64'));
      return Buffer.concat([
        decipher.update(Buffer.from(dataPart, 'base64')),
        decipher.final(),
      ]).toString('utf8');
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

/** Vrai si la valeur porte l'enveloppe de chiffrement (par opposition à un secret hérité en clair). */
export function isEncrypted(stored: string): boolean {
  return stored.startsWith(`${ENVELOPE_PREFIX}:`) && stored.split(':').length === 4;
}
