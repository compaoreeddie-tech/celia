# CELIA : suivi des expressions de besoin

Application web : Gestion → Comptabilité → (accord DAF) → Gestion, avec traçabilité, import de PDF, indicateurs, codes et étiquettes d'équipement.

- **Site** : fichiers statiques (`index.html`, `shim.js`, `config.js`), hébergés sur GitHub Pages.
- **Données, comptes, PDF, temps réel** : Supabase.
- **Lecture automatique des PDF** : Gemini (Google), appelé par la fonction Supabase `lire-pdf`. La clé reste sur le serveur.

## Mise en service (une seule fois)

1. **Supabase, base de données** : ouvrez *SQL Editor* et exécutez `supabase/schema.sql`.
2. **Supabase, adresse du site** : *Authentication > URL Configuration*. Mettez l'adresse GitHub Pages dans *Site URL* et dans *Redirect URLs*.
3. **Clé Gemini** : créez une clé gratuite sur https://aistudio.google.com/apikey, puis dans Supabase *Edge Functions > Secrets* ajoutez `GEMINI_API_KEY`.
4. **Fonction de lecture des PDF** : déployez `supabase/functions/lire-pdf` (nom : `lire-pdf`, vérification JWT activée).
5. **config.js** : renseignez l'URL du projet et la clé publique (*anon* ou *publishable*). Jamais la clé `service_role`.
6. **GitHub Pages** : *Settings > Pages > Deploy from a branch > main / (root)*.

Le **premier compte créé** devient administrateur. Il attribue ensuite les rôles dans l'onglet Paramètres.
