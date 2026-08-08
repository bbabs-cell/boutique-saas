-- Relie une notification au produit concerné.
--
-- La déduplication des alertes de stock cherchait jusqu'ici le nom du produit dans le texte du
-- message (`message LIKE '%« Riz 5kg »%'`). Deux défauts : un filtre non indexable exécuté au
-- cœur de la transaction de vente, pour chaque produit vendu ; et deux produits portant le même
-- nom se dédupliquaient mutuellement.
--
-- La colonne est facultative : les notifications sans produit (paiement reçu, abonnement proche
-- de l'expiration) n'en ont pas, et les notifications déjà en base restent valides telles quelles.

ALTER TABLE "notifications" ADD COLUMN "productId" TEXT;

ALTER TABLE "notifications"
  ADD CONSTRAINT "notifications_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Index aligné sur la requête de déduplication : tenant, produit, type, puis fenêtre de temps.
CREATE INDEX "notifications_tenantId_productId_type_createdAt_idx"
  ON "notifications"("tenantId", "productId", "type", "createdAt");
